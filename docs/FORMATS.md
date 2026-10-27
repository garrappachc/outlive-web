# Recovered file formats

All integer fields below are little endian unless stated otherwise. Offsets are relative to the section or record indicated. Original bytes are retained in `public/assets/raw/`. Parsers reject inconsistent section sizes and out-of-bounds reads.

## DAT directory

`u32 count`, followed by `count` entries: `char name[32]` (NUL-terminated), `u32 absoluteOffset`. Entry length is the next offset minus this offset, or EOF for the last entry. The installed Outlive.dat contains 114 entries, with first payload at byte 4108.

## GRAPH_SPR

Header: five u32 words: version=1, 0, 0, spriteCount=13121, payloadBytes.

Each of the `spriteCount` descriptors is 20 bytes: `u32 pixelOffset, paletteOffset, width, height, paletteCount`. Payload immediately follows all descriptors. Palette entries are RGB565 u16, 256 entries per bank.

RLE starts at `pixelOffset`, with destination x=y=0. Each run has `u16 deltaY`, `i16 deltaXInBytes`, `u8 count`, followed by `count` palette indices. Advance y by deltaY and x by deltaXInBytes/2, write the indices and advance x by count. The four-byte word 0xffffffff terminates the stream; the shipped data also has an ff byte after it. Native code uses unsigned deltaY; all nonterminal observed values fit signed 16-bit.

Descriptor fields and decoder behavior are supported by the Editor native addresses recorded in STATUS.md. Decoding all records bounds-checks successfully.

Default palettes on many sprites are intentionally unsuitable for final unit rendering. Use the object's SUBPALETA bank to recover its colors.

## SUBPALETA

`u32 count=60, u32 payloadBytes`, followed by 16-byte records `{u32 offset, typeId, colors, variants}`. Remaining bytes are RGB565 palettes. A bank contains 256×2 bytes. Per-color stride is `variants×512`. Standard playable types provide nine team-color entries. Meaning of all additional variants remains unresolved.

## INFOTIPO

`u32 count=331`, then records `{u32 typeId, u8 payload[907]}`. **Type IDs are not dense: array position is not type ID.** Next comes a u32-sized byte blob, then `u32 gridCount=301` and `gridCount×48` bytes.

Offsets relative to the beginning of a 911-byte record, including its ID:

| Offset | Field | Confidence |
| --- | --- | --- |
| 0 | u32 type ID | Structural |
| 4 | Six 14-byte graphics records: pointer placeholder, i16 x/y, u8 width/height, u16 sprite/flags | Structural; animation meanings incomplete |
| 489, 490 | u8 primary / secondary firing delay, native ticks | Native per-slot counter assignment at 0x4da9ef–0x4da9f6; seconds conversion unresolved |
| 493, 495 | u16 primary / secondary projectile type candidate | Data inference; retained, not yet rendered |
| 497, 498 | u8 primary / secondary target mask: 1 ground unit, 2 aircraft, 4 building | Native bit tests at 0x405ac3 / 0x405adb |
| 499, 501 | u16 primary / secondary base damage | Native per-slot load at 0x4daa8a; final damage formula unresolved |
| 503 | Unit name, fixed field through byte 534 | Observed text |
| 537 | Offset into subsequent byte blob | Appears to address scanline hit masks |
| 546 | u16 maximum HP | Strong data inference; matches map HPs |
| 550 | u8 armor candidate | Inferred |
| 551 | u8 base attack range | Native fallback load at 0x403ed5; original GUARD_MSK disc |
| 552 | u8 minimum attack range | Excluded inner GUARD_MSK disc at 0x40b1a0 / 0x4f8060; zero in the original records |
| 553 | u8 base sight range | Native fallback load at 0x404192; sight-mask shape unresolved |
| 554 | u8 ground flag, nonzero ground / zero aircraft | Native target classification at 0x405a78 |
| 555, 557 | u16 drawing extents | Inferred |
| 564 | u16 credit cost | Native construction payment 0x4e38c0 |
| 352, 354 | i16 sprite draw offset | Native 0x4d3ce0 |
| 608 | u8 speed index into MOVE curves | Native 0x4c7930 |
| 617, 621 | i32 gatherer unload rate / cargo capacity | Native 0x4e6a90 / 0x4e6670 |
| 868, 870 | u16 power supply / demand | Native 0x4d4180 |
| 881–893 | i32 ore rate, depot capacity, scrap ore per HP, depletion step | Native 0x4ee180 / 0x4edbb0 |
| 566 | u16 build time, 5 Hz slow ticks | Native 0x4e0900 / 0x4e38c0 |
| 572 | Faction byte, 0 human / 1 robot / 3 neutral | Data inference |
| 574 | Footprint size candidate | Inferred |
| 752 | Twenty `{u16 spriteBase, u16 gridId}` pairs | Structural |

Composition grid: six columns, eight rows, **column-major**, bytes indexed `column×8+row`. ff means empty; otherwise the sprite is `spriteBase+value`, positioned at `column×48,row×24`. Stage index 9 produces constructed building bodies. Later states represent other appearances; exact state mapping remains open. Mobile graphics and animated overlays use the six records at offset 4 rather than these grids.

### Native weapon rules

The recovered gameplay executable stores the 907-byte payload without the serialized four-byte ID: subtract four from the record offsets above when reading native field accesses. The entity's type-record pointer is at +0x24.

At 0x405a65–0x405a82, payload category +0x160 equal to 1 selects target bit 4; otherwise payload ground flag +0x226 selects bit 1 when nonzero, bit 2 when zero. Primary and secondary masks are tested independently.

Weapon-enable dispatch at 0x40d000 uses the type-index table at 0x40d10c. Ordinary armed types enable slot 0 only. Fighter (type 10) jumps to 0x40d0cc, returning true for either slot. Chopper (9), Tempest (28), and Avenger (33) enable slot 0 unconditionally and query research 41, 114, and 116 respectively for slot 1. Towers disable both slots while under construction or demolition (runtime states 12 and 17). The preceding player check disables every slot when the owner is defeated. Both runtime gates are represented in the browser. Research IDs do not imply that the rest of the research system is implemented.

`node tools/verify-combat-native.mjs /path/to/Outlive.exe` checks the exact executable hash, instruction bytes, and dispatch table without changing or executing the binary. These are static findings, not differential runtime tests. The attempted REA/Ghidra gameplay queries timed out; no successful decompilation evidence is claimed for them.

The browser uses these masks, weapon gates, ranges (GUARD_MSK discs) and delays (15 Hz ticks). Damage and armor formulas are in [MECHANICS.md](MECHANICS.md).

## Terrain

Header `{u32 tileCount, paletteCount, pixelBytes}`. Each tile has a 16-byte descriptor `{u32 pixelOffset, paletteIndex, u8 metadata[8]}`. Then `paletteCount×768` RGB888 bytes, then indexed pixel data. Each tile is 48×24 = 1152 pixels.

Forest: 2373 tiles, 29 palettes. Urban: 1584 tiles, 30 palettes.

Map tile words use low 12 bits for the tile ID. Bit 0x4000 mirrors horizontally: Editor 0x42c75a tests AH bit 0x40 and selects 0x42d7a0, which writes each row backwards starting at destination+96 bytes. Other high bits remain uninterpreted.

## MAP

File starts with `OM\0\0` (u32 0x4d4f). Header length is 3776.

| Offset | Field |
| --- | --- |
| 16 | Terrain selector: 0 urban, 1 forest |
| 20 / 24 | u32 width / height |
| 28 / 32 / 36 | u32 playerCount / objectCount / spawnCount |
| 176 | NUL-terminated map title |
| 240 | NUL-terminated description |

Players: `playerCount` records of 2188 bytes starting at 3776. Player-relative fields: +4 faction, +8 color, +16 credits, +20/+24 starting x/y, +2124 name. Additional briefing/objective text exists and is not yet used.

Terrain: starts at `3776+playerCount×2188`, width×height u16 words, serialized rows. After terrain there are 544 bytes not yet interpreted. Then `objectCount+spawnCount` 18-byte object records: u8 owner, u16 typeId, u8 x, u8 y, 13 opaque bytes. First two opaque bytes closely match starting HP; remaining bytes include state and stored pointer-like values. Last `spawnCount` records are start positions, generally type 137. Owner 8 denotes neutral objects. After the objects come the locations and events (0x521220, 0x51a6a0; layout in `parseEvents`, `tools/maps.mjs`, semantics in `public/sim/triggers.mjs`). The last opaque object byte holds the group (low nibble) and hero slot (high), 15 none.

## String tables

`u32 count, u32 textBytes, u32 offsets[count], text[textBytes]`. Text is NUL-terminated Windows-1252. HELP uses byte 3 around emphasized terms; the browser reference removes that marker.

## PICT

`u32 count, u32 pixelBytes, u32 depth=16`, then count records `{u32 offset,width,height}` and contiguous RGB565 pixel data. Imported losslessly to PNG.

## SOUND and SOUND_MENU

Header `{u32 count,channels,sampleRate,bitsPerSample}`, followed by count 32-byte records. Each record contains PCM byte length at +12 and a relocated data pointer at +24. PCM buffers are contiguous at the end of the section. The extractor derives the section's relocation delta from the sum of lengths and verifies every subsequent offset against the running cursor. WAV wrappers use the header's PCM settings; PCM bytes themselves are unchanged. Intermediate data, including event associations, is still opaque.

SOUND has 489 records, SOUND_MENU three. The header is `{count, groupCount, sampleRate, bitsPerSample, …}`: the native loader 0x541860 creates every buffer as **mono** PCM (WAVEFORMATEX tag/channels 0x10001) at 22050 Hz, 16-bit. Earlier builds read the group count (2) as a channel count, which played effects at double speed.

## Music

Music.dat uses the standard archive directory, containing one MUSIC section. The section is `u32 count=7`, followed by `{u32 offset, length}` pairs and raw sample buffers. It is streamed through a stereo PCM16 22050 Hz buffer (0x501e30 → 0x542c20(0x5622, 16, 2)), which the wrappers use. The complete original Music.dat is retained as well.

## Still opaque

GRAPH_MENU and GRAPH_INT mixed graphics collections, HOT/HOT_MENU, FONT, SIMBOLO, FOG_MSK (MOVE and GUARD_MSK layouts are in MECHANICS.md), campaign bundle, research definitions, market/intelligence rules, video PAF streams, map triggers and saved games. Their original bytes are preserved; no claim of recovery follows merely from finding a section name.
