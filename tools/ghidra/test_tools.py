"""Checks for layout validation, sparse enum IDs, and renamed call-graph helpers."""
import copy
import json
from pathlib import Path
import tempfile
import unittest
from prepare import validate, identifier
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


class ExportTests(unittest.TestCase):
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


if __name__ == '__main__':
    unittest.main()
