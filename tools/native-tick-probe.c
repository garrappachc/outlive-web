// Linux/i386 host for the original simulation dispatchers. No game code is
// patched. The JS driver validates the executable hash and supplies a versioned
// fixture.
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <unistd.h>
#define U16(p) (*(uint16_t *)(p))
#define S16(p) (*(int16_t *)(p))
#define U32(p) (*(uint32_t *)(p))
#define PTR(p, v) (*(void **)(p) = (v))
#define THIS __attribute__((thiscall))
#define FAST __attribute__((fastcall))
_Static_assert(sizeof(void *) == 4, "Build this probe with gcc -m32");
// TCK3 input: 64-byte header, count*(215-byte entity + 907-byte type),
// 0x60000-byte map, 0x20000-byte path costs, MOVE, GUARD_MSK, 384*907 types.
// Header u32s: magic,width,height,count,tick,seed,MOVE size,GUARD size,
// followed by six wind fields, player count, and research owner flags
// (43: bits 0-1, 36: 2-3, 38: 8-9, 40: 16-17, 117: 24-25). No pointers.
static unsigned tick, count, width, height;
static unsigned char *entities, *map, *movement, *battle;
static double random_state[2];
static unsigned char *targeting;
static void fail(const char *s) {
  fprintf(stderr, "native tick %u: %s\n", tick, s);
  exit(2);
}
static void timeout(int sig) {
  (void)sig;
  _exit(124);
}
static void *alloc(size_t n) {
  void *p = calloc(1, n);
  if (!p)
    fail("allocation failed");
  return p;
}
static unsigned char *read_file(const char *name, size_t *size) {
  FILE *f = fopen(name, "rb");
  if (!f)
    fail(name);
  if (fseek(f, 0, SEEK_END))
    fail("seek");
  long n = ftell(f);
  rewind(f);
  if (n < 0 || n > 64 * 1024 * 1024)
    fail("invalid file size");
  unsigned char *p = alloc(n + 1);
  if (fread(p, 1, n, f) != (size_t)n)
    fail("short read");
  fclose(f);
  *size = n;
  return p;
}
// Canonical unit identities survive native slot recycling; effects have a
// separate lifetime and are compared by their gameplay fields rather than
// allocation IDs.
static unsigned identities[4096], slots[4096], unit_count;
static unsigned char dead[4096];
static unsigned identity(unsigned slot) { return slot ? identities[slot] : 0; }
static void refresh_identities(void) {
  unsigned active[4096], n = 0;
  unsigned char present[4096] = {0}, *pool = *(unsigned char **)0x5962a8;
  for (unsigned slot = U16(pool + 0x2000); slot; slot = U16(pool + slot * 2)) {
    if (slot >= 4096 || n >= 4096)
      fail("invalid unit list");
    active[n++] = slot;
    present[slot] = 1;
  }
  for (unsigned i = 1; i <= unit_count; i++)
    if (!present[slots[i]])
      dead[i] = 1;
  while (n) {
    unsigned slot = active[--n], id = identities[slot];
    unsigned char *e = entities + slot * 0xd7;
    if (!id || (dead[id] && e[0x45] != 3)) {
      if (unit_count >= 4095)
        fail("too many unit lifetimes");
      id = ++unit_count;
      identities[slot] = id;
      slots[id] = slot;
    }
    if (e[0x45] == 3)
      dead[id] = 1;
  }
}
static void snapshot(void) {
  refresh_identities();
  printf("{\"tick\":%u,\"seed\":%.0f,\"wind\":[", tick, random_state[0]);
  for (unsigned i = 0; i < 6; i++)
    printf("%s%u", i ? "," : "", U32(battle + 0xea + i * 4));
  printf("],\"pathBudget\":%u,\"entities\":[", U32(movement + 0x8ed18));
  for (unsigned id = 1; id <= unit_count; id++) {
    unsigned slot = slots[id];
    unsigned char *e = entities + slot * 0xd7;
    printf("%s{\"id\":%u,\"alive\":%s", id > 1 ? "," : "", id,
           dead[id] ? "false" : "true");
    if (dead[id]) {
      printf("}");
      continue;
    }
    printf(",\"type\":%u,\"owner\":%u,\"hp\":%u,\"hpFrac\":%u,\"pixel\":[%d,%d]"
           ",\"cell\":[%u,%u]",
           U16(e + 0x41), e[0x43], U16(e + 0x5a), U16(e + 0x9d), S16(e + 0x2d),
           S16(e + 0x2f), e[0x60], e[0x61]);
    if ((U16(e + 0x41) == 11 || U16(e + 0x41) == 9 || U16(e + 0x41) == 10 ||
         U16(e + 0x41) == 34 || U16(e + 0x41) == 35))
      // 0x402730 reuses offset 0x3f for a 0/1 idle hover animation.
      // The fixture contract starts airborne and excludes takeoff/landing.
      printf(",\"altitude\":%u", e[0x3f] <= 1 ? 0 : e[0x3f]);
    if (U16(e + 0x41) == 5)
      printf(",\"napalm\":[%u,%u]", e[0xa0], U32(e + 0x5c));
    printf(",\"queuedOrders\":%u", e[0x46]);
    if (U16(e + 0x41) == 29)
      printf(",\"radioactiveEnergy\":%u", U32(e + 0x5c));
    if (U16(e + 0x41) == 9)
      printf(",\"incendiaryEnergy\":%u", U32(e + 0x5c));
    if (U16(e + 0x41) == 35)
      printf(",\"missileReserve\":%u", U32(e + 0xa0));
    if (U16(e + 0x41) == 256) {
      printf(",\"resource\":%u}", U32(e + 0xbd));
      continue;
    }
    printf(",\"reserved\":[%u,%u],\"facing\":[%u,%u,%u,%u],\"turnWait\":[%u,%u]"
           ",\"cooldowns\":[%u,%u],"
           "\"paralysis\":%u,\"pathStatus\":%u,\"movement\":%u,\"order\":[%u,%"
           "u,%u,%u],\"autoTarget\":%u,\"waypoints\":[",
           e[0x62], e[0x63], e[0] & 15, e[0] >> 4, e[6] & 15, e[6] >> 4,
           (U16(e) >> 8) & 31, (U16(e + 6) >> 8) & 31, e[0x66], e[0x67],
           U16(e + 0x85), e[0x59], e[0x59] == 3 ? e[0x91] : 0, e[0x4d], e[0x4e],
           e[0x4f], identity(U16(e + 0x50)),
           identity(e[0x59] == 3 ? U16(e + 0x6d)
                                 : U16(targeting + 0x66200 + slot * 2)));
    unsigned head = U16(movement + 0x88b00 + slot * 2), comma = 0;
    while (head) {
      if (comma >= 8192 || head >= 8192)
        fail("invalid waypoint list");
      unsigned char *node = movement + 0x80b00 + head * 4;
      printf("%s[%u,%u]", comma++ ? "," : "", node[0], node[1]);
      head = U16(node + 2);
    }
    printf("],\"candidates\":[");
    head = U16(targeting + 0x64200 + slot * 2);
    comma = 0;
    unsigned nodes = 0;
    while (head) {
      if (++nodes > 49151 || head >= 49152)
        fail("invalid targeting list");
      unsigned char *node = targeting + head * 8;
      for (unsigned j = 0; j < 4; j++) {
        unsigned candidate = (U32(node + (j / 2) * 4) >> (12 * (j % 2))) & 4095;
        if (candidate)
          printf("%s%u", comma++ ? "," : "", identity(candidate));
      }
      head = node[3] + 256 * node[7];
    }
    printf("]}");
  }
  printf("],\"occupancy\":[");
  unsigned comma = 0;
  for (unsigned x = 1; x < width - 1; x++)
    for (unsigned y = 1; y < height - 1; y++) {
      unsigned cell = U32(map + (x * 256 + y) * 4), id = cell & 4095,
               reserved = !!(cell & 0x4000000);
      if (id || reserved)
        printf("%s[%u,%u,%u,%u]", comma++ ? "," : "", x, y, identity(id),
               reserved);
    }
  printf("],\"airOccupancy\":[");
  comma = 0;
  for (unsigned x = 1; x < width - 1; x++)
    for (unsigned y = 1; y < height - 1; y++) {
      unsigned cell = U32(map + (x * 256 + y) * 4), id = (cell >> 12) & 4095,
               reserved = !!(cell & 0x8000000);
      if (id || reserved)
        printf("%s[%u,%u,%u,%u]", comma++ ? "," : "", x, y, identity(id),
               reserved);
    }
  printf("],\"pathCosts\":[");
  comma = 0;
  for (unsigned layer = 0; layer < 2; layer++)
    for (unsigned x = 0; x < width; x++)
      for (unsigned y = 0; y < height; y++) {
        unsigned cost = movement[0x20b00 + layer * 0x10000 + x * 256 + y];
        if (cost != 1)
          printf("%s[%u,%u,%u,%u]", comma++ ? "," : "", layer, x, y, cost);
      }
  printf("],\"projectiles\":[");
  comma = 0;
  unsigned char *pool = *(unsigned char **)0x5962a8;
  for (unsigned head = U16(pool + 0x2002), steps = 0; head;
       head = U16(pool + head * 2)) {
    if (head >= 4096 || ++steps > 4096)
      fail("invalid effect list");
    unsigned char *e = entities + head * 0xd7;
    if (e[0x45] != 0x81 && e[0x45] != 0x82)
      continue;
    printf("%s[%u,%u,%u,%u,%u,%u,%u,%u,%d,%d,%d,%d,%d,%d,%u,%u,%d,%d,%d,%u,%u]",
           comma++ ? "," : "", U16(e + 0x41), e[0x43], identity(U16(e + 0x51)),
           identity(U16(e + 0x53)), U16(e + 0x55), e[0x57], e[0x58], e[0x62],
           S16(e + 0x5a), S16(e + 0x5c), S16(e + 0x5e), S16(e + 0x60),
           S16(e + 0x2d), S16(e + 0x2f), e[0x63], e[0x64], S16(e + 0x65),
           S16(e + 0x69), S16(e + 0x67), e[0x6d], U32(e + 0x4d));
  }
  printf("],\"clouds\":[");
  comma = 0;
  for (unsigned head = U16(pool + 0x2002), steps = 0; head;
       head = U16(pool + head * 2)) {
    if (head >= 4096 || ++steps > 4096)
      fail("invalid effect list");
    unsigned char *e = entities + head * 0xd7;
    if (U16(e + 0x41) != 162 || (e[0x45] != 0x89 && e[0x45] != 0x8a))
      continue;
    printf("%s[%u,%u,%u,%u,%u,%u]", comma++ ? "," : "", e[0x57], e[0x58],
           U16(e + 0x55), U32(e + 0x4d), U16(e + 0x6b), e[0x45]);
  }
  printf("],\"gasClouds\":[");
  comma = 0;
  for (unsigned head = U16(pool + 0x2002), steps = 0; head;
       head = U16(pool + head * 2)) {
    if (head >= 4096 || ++steps > 4096)
      fail("invalid effect list");
    unsigned char *e = entities + head * 0xd7;
    if (U16(e + 0x41) != 93 || (e[0x45] != 0x89 && e[0x45] != 0x8a))
      continue;
    printf("%s[%u,%u,%u,%u,%u,%u]", comma++ ? "," : "", e[0x57], e[0x58],
           U16(e + 0x55), U32(e + 0x4d), U16(e + 0x6b), e[0x45]);
  }
  printf("],\"sonicWaves\":[");
  comma = 0;
  for (unsigned head = U16(pool + 0x2002), steps = 0; head;
       head = U16(pool + head * 2)) {
    if (head >= 4096 || ++steps > 4096)
      fail("invalid effect list");
    unsigned char *e = entities + head * 0xd7;
    if (e[0x45] != 0x94)
      continue;
    printf("%s[%u,%u,%u,%u,%u,%u,%u,%u,%d,%d,%d,%d,%d,%d,%u,%u]",
           comma++ ? "," : "", U16(e + 0x41), e[0x43], identity(U16(e + 0x51)),
           identity(U16(e + 0x53)), U16(e + 0x55), e[0x57], e[0x58], e[0x62],
           S16(e + 0x5a), S16(e + 0x5c), S16(e + 0x5e), S16(e + 0x60),
           S16(e + 0x2d), S16(e + 0x2f), U16(e + 0x6b), U16(e + 0x6e));
  }
  printf("],\"fires\":[");
  comma = 0;
  for (unsigned head = U16(pool + 0x2002), steps = 0; head;
       head = U16(pool + head * 2)) {
    if (head >= 4096 || ++steps > 4096)
      fail("invalid effect list");
    unsigned char *e = entities + head * 0xd7;
    if (e[0x45] != 0x85)
      continue;
    printf("%s[%u,%u,%u,%u,%d,%d]", comma++ ? "," : "", identity(U16(e + 0x51)),
           U16(e + 0x41), U16(e + 0x53), U16(e + 0x55), S16(e + 0x2d),
           S16(e + 0x2f));
  }
  printf("],\"flames\":[");
  comma = 0;
  for (unsigned head = U16(pool + 0x2002), steps = 0; head;
       head = U16(pool + head * 2)) {
    if (head >= 4096 || ++steps > 4096)
      fail("invalid effect list");
    unsigned char *e = entities + head * 0xd7;
    if (e[0x45] != 0x8c)
      continue;
    printf("%s[%u,%u,%u,%u,%u,%u,%u,%u,%u,%d,%d]", comma++ ? "," : "",
           U16(e + 0x41), e[0x43], identity(U16(e + 0x51)),
           identity(U16(e + 0x53)), U16(e + 0x55), U32(e + 0x4d), e[0x57],
           e[0x58], e[0x62], S16(e + 0x2d), S16(e + 0x2f));
  }
  printf("],\"beams\":[");
  comma = 0;
  for (unsigned head = U16(pool + 0x2002), steps = 0; head;
       head = U16(pool + head * 2)) {
    if (head >= 4096 || ++steps > 4096)
      fail("invalid effect list");
    unsigned char *e = entities + head * 0xd7;
    if (e[0x45] != 0x92)
      continue;
    printf("%s[%u,%u,%u,%u,%u,%u,%d,%d,%d,%d,%d,%d]", comma++ ? "," : "",
           U16(e + 0x41), e[0x43], identity(U16(e + 0x51)),
           identity(U16(e + 0x53)), U16(e + 0x55), U32(e + 0x4d), S16(e + 0x5a),
           S16(e + 0x5c), S16(e + 0x5e), S16(e + 0x60), S16(e + 0x2d),
           S16(e + 0x2f));
  }
  printf("],\"homingMissiles\":[");
  comma = 0;
  for (unsigned head = U16(pool + 0x2002), steps = 0; head;
       head = U16(pool + head * 2)) {
    if (head >= 4096 || ++steps > 4096)
      fail("invalid effect list");
    unsigned char *e = entities + head * 0xd7;
    if (e[0x45] != 0x93)
      continue;
    printf("%s[%u,%u,%u,%u,%u,%u,%u,%u,%d,%d,%d,%d,%d,%d,%u,%u]",
           comma++ ? "," : "", U16(e + 0x41), e[0x43], identity(U16(e + 0x51)),
           identity(U16(e + 0x53)), U16(e + 0x55), e[0x57], e[0x58], e[0x62],
           S16(e + 0x5a), S16(e + 0x5c), S16(e + 0x5e), S16(e + 0x60),
           S16(e + 0x2d), S16(e + 0x2f), e[0x47], U32(e + 0x4d));
  }
  printf("],\"trails\":[");
  comma = 0;
  for (unsigned head = U16(pool + 0x2002), steps = 0; head;
       head = U16(pool + head * 2)) {
    if (head >= 4096 || ++steps > 4096)
      fail("invalid effect list");
    unsigned char *e = entities + head * 0xd7;
    unsigned type = U16(e + 0x41);
    if (type == 101 || type == 102 || type == 159)
      printf("%s[%u,%d,%d]", comma++ ? "," : "", type, S16(e + 0x2d),
             S16(e + 0x2f));
  }
  printf("],\"pendingImpacts\":[");
  comma = 0;
  for (unsigned head = U16(pool + 0x2002), steps = 0; head;
       head = U16(pool + head * 2)) {
    if (head >= 4096 || ++steps > 4096)
      fail("invalid effect list");
    unsigned char *e = entities + head * 0xd7;
    if (e[0x45] != 0x80)
      continue;
    printf("%s[%u,%u,%u,%u,%u,%u,%u]", comma++ ? "," : "", U16(e + 0x41),
           e[0x43], identity(U16(e + 0x51)), identity(U16(e + 0x53)),
           U16(e + 0x55), e[0x57], e[0x58]);
  }
  printf("]}\n");
  fflush(stdout);
}
int main(int argc, char **argv) {
  if (argc != 3)
    fail("usage: probe executable fixture.bin");
  signal(SIGALRM, timeout);
  alarm(10);
  size_t n;
  unsigned char *file = read_file(argv[1], &n);
  if (n < 248 || U32(file + 0x3c) > n - 248)
    fail("invalid PE");
  unsigned char *pe = file + U32(file + 0x3c), *opt = pe + 24;
  if (U32(pe) != 0x4550 || U32(opt + 28) != 0x400000)
    fail("wrong PE");
  unsigned image_size = U32(opt + 56);
  void *base =
      mmap((void *)0x400000, image_size, PROT_READ | PROT_WRITE | PROT_EXEC,
           MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED_NOREPLACE, -1, 0);
  if (base == MAP_FAILED)
    fail("cannot map executable at 0x400000");
  unsigned char *section = opt + U16(pe + 20);
  for (unsigned i = 0; i < U16(pe + 6); i++, section += 40) {
    if (section + 40 > file + n || U32(section + 20) > n ||
        U32(section + 16) > n - U32(section + 20) ||
        U32(section + 12) > image_size ||
        U32(section + 16) > image_size - U32(section + 12))
      fail("invalid PE section");
    memcpy((char *)base + U32(section + 12), file + U32(section + 20),
           U32(section + 16));
  }
  unsigned char *input = read_file(argv[2], &n);
  if (n < 64 || U32(input) != 0x334b4354)
    fail("invalid tick fixture");
  width = U32(input + 4);
  height = U32(input + 8);
  count = U32(input + 12);
  tick = U32(input + 16);
  unsigned move_size = U32(input + 24), guard_size = U32(input + 28);
  if (width < 8 || width > 256 || height < 8 || height > 256 || count > 32 ||
      move_size < 0x704 || guard_size < 0x4364 ||
      n != 64 + (size_t)count * (0xd7 + 907) + 0x80000 + move_size +
               guard_size + 384 * 907)
    fail("invalid fixture sizes");
  random_state[0] = U32(input + 20);
  PTR(0x59608c, random_state);
  entities = alloc(4096 * 0xd7);
  PTR(0x597a24, entities);
  map = alloc(0x60000);
  PTR(0x595994, map);
  movement = alloc(0x8ed20);
  PTR(0x596eb8, movement);
  ((void *(FAST *)(void *))0x4c75c0)(movement);
  battle = alloc(0x200);
  PTR(0x596ecc, battle);
  memcpy(battle + 0xea, input + 32, 24);
  U32(battle + 0x182) = ((tick / 3) - 1) & 3;
  U32(battle + 0x172) = tick & 31;
  U32(battle + 0x176) = (tick / 32) & 15;
  U32(battle + 0x186) = tick % 32;
  U32(battle + 0x17e) = (tick / 2) & 15;
  U32(battle + 0x18a) = tick % 2;
  U32(battle + 0x17a) = (tick / 4) & 15;
  U32(battle + 0x18e) = tick % 4;
  unsigned char *world = alloc(0x30000);
  PTR(0x5959a0, world);
  U32(world + 0x2e584) = width;
  U32(world + 0x2e588) = height;
  unsigned char *manager = alloc(0x2020), *players = alloc(9 * 0xdd37),
                *starts = alloc(9 * 0x88c);
  PTR(0x597b38, manager);
  PTR(manager, starts);
  PTR(manager + 4, players);
  U32(manager + 0x200a) = U32(input + 56);
  U32(manager + 0x200e) = 7; // Observer: no local-player UI/audio callbacks.
  for (unsigned i = 0; i < 9; i++) {
    starts[i * 0x88c + 0x44 + i] = 2;
    U32(starts + i * 0x88c + 0x10) = 10000;
  }
  unsigned char *pool = alloc(0x2014);
  PTR(0x5962a8, pool);
  ((void(FAST *)(void *))0x4d15e0)(pool);
  for (unsigned i = 1; i <= count; i++)
    if (((unsigned short(FAST *)(void *))0x4d1650)(pool) != i)
      fail("entity allocation");
  // Units and projectiles share the original 4094-slot allocator.
  PTR(0x597b34, alloc(0x1800)); // Audio disabled through original settings.
  unsigned char **constants = alloc(4);
  *constants = alloc(0x1000);
  PTR(0x596ed0, constants);
  unsigned char *research = alloc(0x10000);
  PTR(0x596034, research);
  for (unsigned owner = 0; owner < 2; owner++)
    if (U32(input + 60) & (1U << owner))
      research[0x4b05 + (owner * 256 + 43) * 6] = 3; // Available + completed.
  for (unsigned owner = 0; owner < 2; owner++)
    if (U32(input + 60) & (1U << (owner + 8)))
      research[0x4b05 + (owner * 256 + 38) * 6] = 3;
  for (unsigned owner = 0; owner < 2; owner++)
    if (U32(input + 60) & (1U << (owner + 16)))
      research[0x4b05 + (owner * 256 + 40) * 6] = 3;
  for (unsigned owner = 0; owner < 2; owner++)
    if (U32(input + 60) & (1U << (owner + 24)))
      research[0x4b05 + (owner * 256 + 117) * 6] = 3;
  for (unsigned owner = 0; owner < 2; owner++)
    if (U32(input + 60) & (1u << (owner + 2)))
      research[0x4b05 + (owner * 256 + 36) * 6] = 3;
  unsigned char *commands = alloc(0x1626c);
  PTR(0x597c3c, commands);
  // Initialize the native command free list, including saved automatic orders.
  ((void(FAST *)(void *))0x4cca00)(commands);
  PTR(0x596ed8, alloc(0x70000));
  PTR(0x595bc0, alloc(0x5000));
  PTR(0x59571c, alloc(0x200));
  PTR(0x5959a8, alloc(0x9000));
  PTR(0x5964b4, alloc(0x100));
  PTR(0x596fe8, alloc(0x8000));
  PTR(0x5970f0, alloc(0x200));
  PTR(0x596074, alloc(0x81000));
  PTR(0x597b2c, alloc(0x2000));
  PTR(0x595ff4, alloc(0x414));  // Empty remembered-building display cache.
  PTR(0x59598c, alloc(0xa00));  // Empty messages referring to entities.
  PTR(0x596094, alloc(0x1500)); // Empty selection groups.
  PTR(0x5964b0,
      alloc(9 * 12 *
            0xc9)); // Empty route tables (also read by spawned scraps).

  unsigned char *market = alloc(0x400);
  PTR(0x5930f4, market);
  U32(market + 0x274) = 0x7fffffff;
  unsigned char *types = alloc(384 * 907);
  PTR(0x595ab4, types);
  memcpy(types, input + n - 384 * 907, 384 * 907);
  unsigned char *p = input + 64;
  for (unsigned id = 1; id <= count; id++, p += 0xd7 + 907) {
    unsigned char *e = entities + id * 0xd7;
    memcpy(e, p, 0xd7);
    if (U16(e + 0x41) != 0 && U16(e + 0x41) != 4 && U16(e + 0x41) != 6 &&
        U16(e + 0x41) != 7 && U16(e + 0x41) != 10 && U16(e + 0x41) != 35 &&
        U16(e + 0x41) != 30 && U16(e + 0x41) != 5 && U16(e + 0x41) != 34 &&
        U16(e + 0x41) != 11 && U16(e + 0x41) != 9 && U16(e + 0x41) != 29)
      fail("unsupported type");
    unsigned char *type = types + U16(e + 0x41) * 907;
    memcpy(type, p + 0xd7, 907);
    PTR(e + 0x24, type);
  }
  memcpy(map, p, 0x60000);
  p += 0x60000;
  for (unsigned id = 1; id <= count; id++) {
    unsigned char *e = entities + id * 0xd7;
    U32(map + (e[0x60] * 256 + e[0x61]) * 4) |=
        (U16(e + 0x41) == 11 || U16(e + 0x41) == 9 || U16(e + 0x41) == 10 ||
         U16(e + 0x41) == 34 || U16(e + 0x41) == 35)
            ? (id << 12) | 0xa000000
            : id | 0x5000000;
  }
  ((void(FAST *)(void *))0x4cb810)(movement);
  memcpy(movement + 0x20b00, p, 0x20000);
  p += 0x20000;
  memcpy(movement, p + 4, 0x700);
  PTR(movement + 0x8ed00, p + 0x704);
  for (unsigned i = 0; i < 256; i++)
    if (U32(movement + i * 4))
      U32(movement + i * 4) += (uint32_t)(p + 0x704);
  p += move_size;
  targeting = alloc(0x80000);
  PTR(0x597d90, targeting);
  ((void *(FAST *)(void *))0x4f2d80)(targeting);
  memcpy(targeting + 0x60000, p, 16384);
  memcpy(targeting + 0x68446, p + 0x4004, 0x120);
  for (unsigned i = 0; i < 144; i++)
    PTR(targeting + 0x68206 + i * 4, p + 0x4364 + U32(p + 0x4124 + i * 4));
  // Hide future occupants while registering: createEntity exposes one unit at a
  // time.
  for (unsigned id = 1; id <= count; id++) {
    unsigned char *e = entities + id * 0xd7;
    U32(map + (e[0x60] * 256 + e[0x61]) * 4) &=
        (U16(e + 0x41) == 11 || U16(e + 0x41) == 9 || U16(e + 0x41) == 10 ||
         U16(e + 0x41) == 34 || U16(e + 0x41) == 35)
            ? ~0xfff000U
            : ~0xfffU;
  }
  // Register in creation order, as createEntity does; lists retain insertion
  // order.
  for (unsigned id = 1; id <= count; id++) {
    unsigned char *e = entities + id * 0xd7, *t = *(unsigned char **)(e + 0x24);
    U32(map + (e[0x60] * 256 + e[0x61]) * 4) |=
        (U16(e + 0x41) == 11 || U16(e + 0x41) == 9 || U16(e + 0x41) == 10 ||
         U16(e + 0x41) == 34 || U16(e + 0x41) == 35)
            ? id << 12
            : id;
    ((void(THIS *)(void *, unsigned, unsigned, unsigned))0x4f5730)(
        targeting, id, e[0x60], e[0x61]);
    if (t[0x223])
      ((void(THIS *)(void *, unsigned, unsigned, unsigned))0x4f4800)(
          targeting, id, t[0x223], t[0x224]);
  }
  ((void (*)(unsigned))0x4f4630)(8);
  snapshot();
  alarm(0);
  char line[128];
  while (fgets(line, sizeof(line), stdin)) {
    alarm(10);
    if (!strcmp(line, "quit\n"))
      return 0;
    unsigned id, kind, x, y;
    if (sscanf(line, "command %u %u %u %u", &id, &kind, &x, &y) == 4) {
      if (!id || id > count || kind > 6 || x < 1 || y < 1 ||
          ((kind == 2 || kind == 4) ? x > count : x >= width - 1) ||
          y >= height - 1)
        fail("invalid command");
      // Commands to destroyed initial units are ignored, as in the port.
      // Never apply an old ID to a recycled native effect/unit slot.
      if (dead[id] || ((kind == 2 || kind == 4) && dead[x])) {
        snapshot();
        alarm(0);
        continue;
      }
      unsigned char *e = entities + slots[id] * 0xd7;
      unsigned char order[6] = {
          kind ? 2 : 1, kind ? x : e[0x62], kind ? y : e[0x63], 0, 0, 255};
      if (kind == 6) {
        order[0] = 0x3b;
        order[1] = e[0x62];
        order[2] = e[0x63];
      }
      if (kind == 5)
        order[0] = 0x4f;
      if (kind == 3)
        order[0] = 0x3a;
      if (kind == 2 || kind == 4) {
        unsigned char *target = entities + slots[x] * 0xd7;
        order[0] = kind == 4 ? 0x3a : 3;
        order[1] = target[0x62];
        order[2] = target[0x63];
        U16(order + 3) = slots[x];
      }
      ((void (*)(unsigned, void *))0x40c550)(slots[id], order);
      ((void(FAST *)(unsigned, unsigned, unsigned, void *))0x40d140)(
          0, 0, slots[id], order);
      snapshot();
      alarm(0);
      continue;
    }
    if (strcmp(line, "step\n"))
      fail("unknown request");
    tick++;
    U32(*(unsigned char **)0x597c3c + 0x16264) = tick;
    if (tick % 3 == 0) {
      ((void (*)(void))0x407780)();
      ((void (*)(unsigned))0x401000)((tick / 3) & 1);
    }
    ((void (*)(void))0x402730)();
    snapshot();
    alarm(0);
  }
  return 0;
}
