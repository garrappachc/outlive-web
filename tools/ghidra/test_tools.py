"""Checks for layout validation, sparse enum IDs, and renamed call-graph helpers."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from prepare import validate, identifier, prepare
from decompile import functions, resolve
from callers import paths_to_roots


class AnnotationTests(unittest.TestCase):
    def setUp(self):
        self.spec = json.loads(Path(__file__).with_name('annotations.json').read_text())

    def test_layouts(self):
        validate(self.spec)
        self.assertEqual(int(self.spec['structures']['Entity']['size'], 0), 215)
        self.assertEqual(int(self.spec['structures']['TypeRecord']['size'], 0), 907)
        self.assertEqual(int(self.spec['structures']['Player']['size'], 0), 56631)

    def test_overlap_rejected(self):
        self.spec['structures']['Entity']['fields'].append(['0x45', 'u8', 'collision', ''])
        with self.assertRaisesRegex(ValueError, 'Overlapping'):
            validate(self.spec)

    def test_overrun_rejected(self):
        self.spec['structures']['Entity']['fields'].append(['0xd6', 'u32', 'overrun', ''])
        with self.assertRaisesRegex(ValueError, 'Invalid field'):
            validate(self.spec)

    def test_enum_overflow_rejected(self):
        self.spec['enums']['EntityState']['values']['OVERFLOW'] = '0x100'
        with self.assertRaisesRegex(ValueError, 'exceeds storage'):
            validate(self.spec)

    def test_explicit_overlays_accepted(self):
        fields = self.spec['structures']['EntityWork']['fields']
        self.assertGreater(len(fields), 2)
        self.assertTrue(all(int(f[0], 0) == 0 for f in fields))
        validate(self.spec)

    def test_enum_identifier(self):
        self.assertEqual(identifier('Énergie: On / Off!'), 'ENERGIE_ON_OFF')

    def test_wrong_binary_rejected_before_loading_assets(self):
        with tempfile.TemporaryDirectory() as directory:
            binary = Path(directory) / 'wrong.exe'
            binary.write_bytes(b'not the supported executable')
            with self.assertRaisesRegex(ValueError, 'Different executable build'):
                prepare(binary, Path(directory) / 'missing-assets')


class ExportTests(unittest.TestCase):
    def test_failed_export_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'outlive.c'
            path.write_text('//==== runtimeHelper @ 0054cfb2\n// FAILED: invalid inputs\n')
            result = subprocess.run([sys.executable, str(Path(__file__).with_name('check_export.py')), str(path)],
                                    capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('Decompiler failed for runtimeHelper', result.stderr)

    def test_both_name_formats_and_call_cycles(self):
        for names in [('FUN_00401000', 'FUN_00402730', 'FUN_004e6470'),
                      ('tickSimulation5Hz', 'tickSimulation15Hz', 'dockGathererAtSource')]:
            slow, fast, dock = names
            source = (f'//==== {slow} @ 00401000\nvoid {slow}() {{ {dock}(); }}\n'
                      f'//==== {fast} @ 00402730\nvoid {fast}() {{ }}\n'
                      f'//==== {dock} @ 004e6470\nvoid {dock}() {{ {slow}(); }}\n')
            with tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / 'outlive.c'
                path.write_text(source)
                blocks = functions(path)
                self.assertEqual(resolve(blocks, '0x4e6470')[1], dock)
                self.assertEqual(resolve(blocks, dock)[0], 0x4e6470)
                self.assertEqual(list(paths_to_roots(blocks, dock, 8)), [(dock, slow)])
                with self.assertRaises(ValueError):
                    resolve(blocks, '4e6500')
                Path(str(path) + '.functions.json').write_text(json.dumps([
                    {'address': 0x4e6470, 'name': dock,
                     'ranges': [[0x4e6470, 0x4e6490], [0x4e6500, 0x4e6510]]},
                ]))
                self.assertEqual(resolve(blocks, '4e6501', path)[1], dock)
                with self.assertRaises(ValueError):
                    resolve(blocks, '4e64a0', path)


if __name__ == '__main__':
    unittest.main()
