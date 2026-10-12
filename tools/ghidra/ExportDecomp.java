// Export actual decompiler output with stable address headers; no text rewriting.
// @category Outlive
import ghidra.app.script.GhidraScript;
import ghidra.app.decompiler.*;
import ghidra.program.model.listing.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;

public class ExportDecomp extends GhidraScript {
    public void run() throws Exception {
        String[] args = getScriptArgs();
        if (args.length < 1) throw new IllegalArgumentException("output.c [hex-address ...]");
        Path output = Path.of(args[0]);
        Path temporary = output.resolveSibling(output.getFileName() + ".partial");
        Set<Long> selected = new HashSet<>();
        for (int i=1; i<args.length; i++) selected.add(Long.parseLong(args[i].replaceFirst("^0x", ""), 16));
        DecompInterface decompiler = new DecompInterface();
        int count = 0, failures = 0;
        try {
            if (!decompiler.openProgram(currentProgram)) throw new IOException(decompiler.getLastMessage());
            try (BufferedWriter writer = Files.newBufferedWriter(temporary, StandardCharsets.UTF_8)) {
                writer.write("// Local analysis of Outlive.exe; do not commit or publish this file.\n");
                for (Function function : currentProgram.getFunctionManager().getFunctions(true)) {
                    monitor.checkCancelled();
                    if (!selected.isEmpty() && !selected.contains(function.getEntryPoint().getOffset())) continue;
                    DecompileResults result = decompiler.decompileFunction(function, 60, monitor);
                    writer.write("//==== " + function.getName() + " @ " + function.getEntryPoint() + "\n\n");
                    if (result.decompileCompleted()) writer.write(result.getDecompiledFunction().getC());
                    else { failures++; writer.write("// FAILED: " + result.getErrorMessage() + "\n"); }
                    writer.write("\n"); count++;
                    if (count % 250 == 0) println("Exported " + count + " functions");
                }
            }
            if (count == 0 || (!selected.isEmpty() && count != selected.size()))
                throw new IOException("Missing requested functions");
            if (failures > 0) throw new IOException(failures + " decompilation failures; inspect " + temporary);
            Files.move(temporary, output, StandardCopyOption.REPLACE_EXISTING);
            Files.writeString(output.resolveSibling(output.getFileName() + ".ok"), "functions=" + count + "\nfailures=0\n");
            println("OUTLIVE_EXPORT_OK " + count + " functions");
        } finally { decompiler.dispose(); }
    }
}
