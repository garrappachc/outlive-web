// Linux/i386 host for the original simulation dispatchers. No game code is patched.
// The JS driver validates the executable hash and supplies a versioned fixture.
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
#define FAST __attribute__((fastcall))
_Static_assert(sizeof(void *) == 4, "Build this probe with gcc -m32");
// TCK1 input: 64-byte header, count*(215-byte entity + 907-byte type),
// 0x60000-byte map, 0x20000-byte path costs, MOVE bytes, GUARD_MSK bytes.
// Header u32s: magic,width,height,count,tick,seed,MOVE size,GUARD size,
// followed by six wind fields and eight reserved bytes. No process pointers.
static unsigned tick, count, width, height;
static unsigned char *entities, *map, *movement, *battle;
static double random_state[2];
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
static void snapshot(void) {
  printf("{\"tick\":%u,\"seed\":%.0f,\"wind\":[", tick, random_state[0]);
  for (unsigned i = 0; i < 6; i++)
    printf("%s%u", i ? "," : "", U32(battle + 0xea + i * 4));
  printf("],\"entities\":[");
  for (unsigned id = 1; id <= count; id++) {
    unsigned char *e = entities + id * 0xd7;
    printf("%s{\"id\":%u,\"hp\":%u,\"hpFrac\":%u,\"pixel\":[%d,%d],\"cell\":[%u,%u],\"reserved\":[%"
           "u,%u],\"facing\":[%u,%u,%u,%u],\"turnWait\":[%u,%u],\"cooldowns\":[%u,%u],"
           "\"paralysis\":%u,\"pathStatus\":%u,\"movement\":%u}",
           id > 1 ? "," : "", id, U16(e + 0x5a), U16(e + 0x9d), S16(e + 0x2d), S16(e + 0x2f),
           e[0x60], e[0x61], e[0x62], e[0x63], e[0] & 15, e[0] >> 4, e[6] & 15, e[6] >> 4,
           (U16(e) >> 8) & 31, (U16(e + 6) >> 8) & 31, e[0x66], e[0x67], U16(e + 0x85), e[0x59],
           e[0x59] == 3 ? e[0x91] : 0);
  }
  printf("],\"occupancy\":[");
  unsigned comma = 0;
  for (unsigned x = 1; x < width - 1; x++)
    for (unsigned y = 1; y < height - 1; y++) {
      unsigned cell = U32(map + (x * 256 + y) * 4), id = cell & 4095,
               reserved = !!(cell & 0x4000000);
      if (id || reserved)
        printf("%s[%u,%u,%u,%u]", comma++ ? "," : "", x, y, id, reserved);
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
  void *base = mmap((void *)0x400000, image_size, PROT_READ | PROT_WRITE | PROT_EXEC,
                    MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED_NOREPLACE, -1, 0);
  if (base == MAP_FAILED)
    fail("cannot map executable at 0x400000");
  unsigned char *section = opt + U16(pe + 20);
  for (unsigned i = 0; i < U16(pe + 6); i++, section += 40) {
    if (section + 40 > file + n || U32(section + 20) > n ||
        U32(section + 16) > n - U32(section + 20) || U32(section + 12) > image_size ||
        U32(section + 16) > image_size - U32(section + 12))
      fail("invalid PE section");
    memcpy((char *)base + U32(section + 12), file + U32(section + 20), U32(section + 16));
  }
  unsigned char *input = read_file(argv[2], &n);
  if (n < 64 || U32(input) != 0x314b4354)
    fail("invalid tick fixture");
  width = U32(input + 4);
  height = U32(input + 8);
  count = U32(input + 12);
  tick = U32(input + 16);
  unsigned move_size = U32(input + 24), guard_size = U32(input + 28);
  if (width < 8 || width > 256 || height < 8 || height > 256 || count > 32 || move_size < 0x704 ||
      guard_size < 0x4364 ||
      n != 64 + (size_t)count * (0xd7 + 907) + 0x80000 + move_size + guard_size)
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
  unsigned char *manager = alloc(0x2020), *players = alloc(9 * 0xdd37), *starts = alloc(9 * 0x88c);
  PTR(0x597b38, manager);
  PTR(manager, starts);
  PTR(manager + 4, players);
  U32(manager + 0x200a) = 1;
  U32(manager + 0x200e) = 0;
  for (unsigned i = 0; i < 9; i++) {
    starts[i * 0x88c + 0x44 + i] = 2;
    U32(starts + i * 0x88c + 0x10) = 10000;
  }
  unsigned char *pool = alloc(0x2014);
  PTR(0x5962a8, pool);
  U16(pool + 0x2000) = count;
  for (unsigned i = 1; i <= count; i++)
    U16(pool + i * 2) = i - 1;
  // These scenarios cannot spawn entities/effects; unsupported cases are rejected by the driver.
  PTR(0x597b34, alloc(0x1800)); // Audio disabled through original settings.
  unsigned char **constants = alloc(4);
  *constants = alloc(0x1000);
  PTR(0x596ed0, constants);
  PTR(0x596034, alloc(0x10000));
  PTR(0x597c3c, alloc(0x16268));
  PTR(0x596ed8, alloc(0x70000));
  PTR(0x595bc0, alloc(0x5000));
  PTR(0x59571c, alloc(0x200));
  PTR(0x5959a8, alloc(0x9000));
  PTR(0x5964b4, alloc(0x100));
  PTR(0x596fe8, alloc(0x8000));
  PTR(0x5970f0, alloc(0x200));
  PTR(0x596074, alloc(0x81000));
  PTR(0x597b2c, alloc(0x2000));
  unsigned char *market = alloc(0x400);
  PTR(0x5930f4, market);
  U32(market + 0x274) = 0x7fffffff;
  unsigned char *types = alloc(384 * 907);
  PTR(0x595ab4, types);
  unsigned char *p = input + 64;
  for (unsigned id = 1; id <= count; id++, p += 0xd7 + 907) {
    unsigned char *e = entities + id * 0xd7;
    memcpy(e, p, 0xd7);
    if (U16(e + 0x41) != 0 && U16(e + 0x41) != 6)
      fail("unsupported type");
    unsigned char *type = types + U16(e + 0x41) * 907;
    memcpy(type, p + 0xd7, 907);
    PTR(e + 0x24, type);
  }
  memcpy(map, p, 0x60000);
  p += 0x60000;
  for (unsigned id = 1; id <= count; id++) {
    unsigned char *e = entities + id * 0xd7;
    U32(map + (e[0x60] * 256 + e[0x61]) * 4) |= id | 0x5000000;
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
  unsigned char *targeting = alloc(0x80000);
  PTR(0x597d90, targeting);
  memcpy(targeting + 0x60000, p, 16384);
  memcpy(targeting + 0x68446, p + 0x4004, 0x120);
  for (unsigned i = 0; i < 144; i++)
    PTR(targeting + 0x68206 + i * 4, p + 0x4364 + U32(p + 0x4124 + i * 4));
  // Original targeting node free-list layout (two high bytes store the link).
  U16(targeting + 0x68200) = 1;
  for (unsigned i = 1; i < 40959; i++) {
    targeting[i * 8 + 3] = (i + 1) & 255;
    targeting[i * 8 + 7] = (i + 1) >> 8;
  }
  snapshot();
  alarm(0);
  char line[128];
  while (fgets(line, sizeof(line), stdin)) {
    alarm(10);
    if (!strcmp(line, "quit\n"))
      return 0;
    unsigned id, kind, x, y;
    if (sscanf(line, "command %u %u %u %u", &id, &kind, &x, &y) == 4) {
      if (!id || id > count || kind > 1 || x < 1 || y < 1 || x >= width - 1 || y >= height - 1)
        fail("invalid command");
      unsigned char *e = entities + id * 0xd7;
      unsigned char order[6] = {kind ? 2 : 1, kind ? x : e[0x62], kind ? y : e[0x63], 0, 0, 255};
      ((void (*)(unsigned, void *))0x40c550)(id, order);
      ((void(FAST *)(unsigned, unsigned, unsigned, void *))0x40d140)(0, 0, id, order);
      snapshot();
      alarm(0);
      continue;
    }
    if (strcmp(line, "step\n"))
      fail("unknown request");
    tick++;
    U32(*(unsigned char **)0x597c3c + 0x16264) = tick;
    if (tick % 3 == 0)
      ((void (*)(unsigned))0x401000)((tick / 3) & 1);
    ((void (*)(void))0x402730)();
    snapshot();
    alarm(0);
  }
  return 0;
}
