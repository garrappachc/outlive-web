// Apply reviewed layouts and names to the supported Outlive.exe build.
// @category Outlive
import ghidra.app.script.GhidraScript;
import ghidra.program.model.address.Address;
import ghidra.program.model.data.*;
import ghidra.program.model.listing.*;
import ghidra.program.model.symbol.SourceType;
import com.google.gson.*;
import java.nio.file.*;
import java.util.*;

public class AnnotateOutlive extends GhidraScript {
    private final Map<String, DataType> types = new LinkedHashMap<>();
    private final CategoryPath category = new CategoryPath("/Outlive");

    private int number(JsonElement value) { return Integer.decode(value.getAsString()); }

    private DataType type(String name) {
        if (name.endsWith("*")) return new PointerDataType(type(name.substring(0, name.length()-1)), 4);
        int open = name.indexOf('[');
        if (open >= 0) {
            int close = name.indexOf(']', open);
            int count = Integer.parseInt(name.substring(open+1, close));
            DataType element = type(name.substring(0, open) + name.substring(close+1));
            return new ArrayDataType(element, count, element.getLength());
        }
        DataType result = types.get(name);
        if (result == null) throw new IllegalArgumentException("Unknown type: " + name);
        return result;
    }

    public void run() throws Exception {
        String[] args = getScriptArgs();
        if (args.length != 3) throw new IllegalArgumentException("annotations.json symbols.csv report.txt");
        JsonObject spec = JsonParser.parseString(Files.readString(Path.of(args[0]))).getAsJsonObject();
        if (!spec.get("binary_sha256").getAsString().equalsIgnoreCase(currentProgram.getExecutableSHA256()))
            throw new IllegalArgumentException("Wrong executable SHA-256");
        if (currentProgram.getDefaultPointerSize() != 4)
            throw new IllegalArgumentException("Expected 32-bit executable");
        types.put("u8", ByteDataType.dataType);
        types.put("i8", SignedByteDataType.dataType);
        types.put("char", CharDataType.dataType);
        types.put("u16", UnsignedShortDataType.dataType);
        types.put("i16", ShortDataType.dataType);
        types.put("u32", UnsignedIntegerDataType.dataType);
        types.put("i32", IntegerDataType.dataType);
        for (var entry : spec.getAsJsonObject("enums").entrySet()) {
            JsonObject row = entry.getValue().getAsJsonObject();
            EnumDataType enumeration = new EnumDataType(category, entry.getKey(), number(row.get("size")));
            for (var value : row.getAsJsonObject("values").entrySet())
                enumeration.add(value.getKey(), Long.decode(value.getValue().getAsString()));
            types.put(entry.getKey(), enumeration);
        }
        // Predeclare records so pointer references and nested composites share one type.
        JsonObject structures = spec.getAsJsonObject("structures");
        for (var entry : structures.entrySet()) {
            JsonObject row = entry.getValue().getAsJsonObject();
            Composite record = row.get("union").getAsBoolean()
                ? new UnionDataType(category, entry.getKey())
                : new StructureDataType(category, entry.getKey(), number(row.get("size")));
            record.setDescription(row.get("comment").getAsString());
            record.setPackingEnabled(false);
            types.put(entry.getKey(), record);
        }
        Set<String> complete = new HashSet<>();
        for (String name : structures.keySet()) fill(name, structures, complete, new HashSet<>());
        DataTypeManager manager = currentProgram.getDataTypeManager();
        for (String name : new ArrayList<>(types.keySet()))
            types.put(name, manager.resolve(types.get(name), DataTypeConflictHandler.REPLACE_HANDLER));
        List<String> report = new ArrayList<>();
        for (JsonElement element : spec.getAsJsonArray("globals")) {
            JsonObject row = element.getAsJsonObject();
            Address address = toAddr(row.get("address").getAsString());
            DataType dataType = type(row.get("type").getAsString());
            if (getInstructionContaining(address) != null)
                throw new IllegalArgumentException("Global points into code: " + address);
            clearListing(address, address.add(dataType.getLength()-1));
            createData(address, dataType);
            createLabel(address, row.get("name").getAsString(), true, SourceType.USER_DEFINED);
            report.add("GLOBAL " + address + " " + row.get("name").getAsString());
        }
        List<List<String>> symbols = csv(Files.readString(Path.of(args[1])));
        for (List<String> row : symbols.subList(1, symbols.size())) {
            if (row.size() != 3) throw new IllegalArgumentException("Invalid symbol row: " + row);
            Address address = toAddr(row.get(0));
            String name = row.get(1), comment = row.get(2);
            if (comment.startsWith("EDITOR_ONLY:")) {
                report.add("SKIP_EDITOR " + address);
                continue;
            }
            Function function = getFunctionAt(address);
            if (function != null) {
                if (!name.isEmpty()) function.setName(name, SourceType.USER_DEFINED);
                function.setComment(comment);
                report.add("FUNCTION " + address + " " + function.getName());
            } else {
                // Interior instruction sites remain labels; never rename their containing function.
                if (!name.isEmpty()) createLabel(address, name, true, SourceType.USER_DEFINED);
                setPlateComment(address, comment);
                report.add("LABEL " + address + " " + name);
            }
        }
        for (JsonElement element : spec.getAsJsonArray("signatures")) {
            JsonObject row = element.getAsJsonObject();
            Function function = getFunctionAt(toAddr(row.get("address").getAsString()));
            if (function == null) throw new IllegalArgumentException("Missing signature function " + row);
            if (row.has("resetInferredParameters") && row.get("resetInferredParameters").getAsBoolean())
                function.replaceParameters(List.of(), Function.FunctionUpdateType.DYNAMIC_STORAGE_ALL_PARAMS,
                    true, SourceType.DEFAULT);
            if (!row.has("parameters")) {
                report.add("SIGNATURE " + function.getEntryPoint());
                continue;
            }
            List<Variable> parameters = new ArrayList<>();
            for (JsonElement p : row.getAsJsonArray("parameters")) {
                JsonArray a = p.getAsJsonArray();
                String name = a.get(0).getAsString();
                DataType dataType = type(a.get(1).getAsString());
                String storage = a.get(2).getAsString();
                parameters.add(storage.matches("[0-9]+")
                    ? new ParameterImpl(name, dataType, Integer.parseInt(storage), currentProgram)
                    : new ParameterImpl(name, dataType, currentProgram.getRegister(storage), currentProgram));
            }
            function.replaceParameters(parameters, Function.FunctionUpdateType.CUSTOM_STORAGE, true, SourceType.USER_DEFINED);
            report.add("SIGNATURE " + function.getEntryPoint());
        }
        for (var entry : structures.entrySet()) {
            DataType record = manager.getDataType(category, entry.getKey());
            int expected = number(entry.getValue().getAsJsonObject().get("size"));
            if (record == null || record.getLength() != expected)
                throw new IllegalStateException("Stored size mismatch: " + entry.getKey());
            report.add("TYPE " + entry.getKey() + " " + record.getLength());
        }
        Files.write(Path.of(args[2]), report);
        println("OUTLIVE_ANNOTATION_OK " + report.size() + " entries");
    }

    private void fill(String name, JsonObject structures, Set<String> complete, Set<String> active) {
        if (complete.contains(name)) return;
        if (!active.add(name)) throw new IllegalArgumentException("Recursive by-value type " + name);
        JsonObject row = structures.getAsJsonObject(name);
        for (JsonElement element : row.getAsJsonArray("fields")) {
            String fieldType = element.getAsJsonArray().get(1).getAsString();
            String base = fieldType.replaceAll("\\[\\d+\\]", "");
            if (structures.has(base)) fill(base, structures, complete, active);
        }
        Composite record = (Composite)types.get(name);
        for (JsonElement element : row.getAsJsonArray("fields")) {
            JsonArray field = element.getAsJsonArray();
            DataType dataType = type(field.get(1).getAsString());
            if (record instanceof Structure)
                ((Structure)record).replaceAtOffset(number(field.get(0)), dataType, dataType.getLength(), field.get(2).getAsString(), field.get(3).getAsString());
            else record.add(dataType, field.get(2).getAsString(), field.get(3).getAsString());
        }
        if (record.getLength() != number(row.get("size")))
            throw new IllegalStateException("Size mismatch " + name + ": " + record.getLength());
        active.remove(name);
        complete.add(name);
    }

    // RFC 4180 subset including quoted commas, quotes and multiline evidence comments.
    private List<List<String>> csv(String text) {
        List<List<String>> rows = new ArrayList<>();
        List<String> row = new ArrayList<>();
        StringBuilder field = new StringBuilder();
        boolean quoted = false;
        for (int i=0; i<text.length(); i++) {
            char c = text.charAt(i);
            if (c == '"') {
                if (quoted && i+1<text.length() && text.charAt(i+1)=='"') { field.append('"'); i++; }
                else quoted = !quoted;
            } else if (!quoted && (c == ',' || c == '\n')) {
                row.add(field.toString()); field.setLength(0);
                if (c == '\n') { rows.add(row); row = new ArrayList<>(); }
            } else if (c != '\r' || quoted) field.append(c);
        }
        if (quoted) throw new IllegalArgumentException("Unterminated CSV quote");
        if (field.length()>0 || !row.isEmpty()) { row.add(field.toString()); rows.add(row); }
        return rows;
    }
}
