// Optional Linux/i386 probe for the recovered executable's selected movement/combat routines.
// Loads the PE sections, but never calls its entry point or Windows APIs. All globals
// consumed by these routines point at synthetic map/entity allocations below.
// Build: gcc -m32 -O2 -fno-pie -no-pie tools/native-movement-probe.c -o /tmp/probe
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <signal.h>
#include <unistd.h>

#define U16(p) (*(uint16_t *)(p))
#define S16(p) (*(int16_t *)(p))
#define U32(p) (*(uint32_t *)(p))
#define PTR(address, value) (*(void **)(address) = (value))
#define N 65536
#define THIS __attribute__((thiscall))
typedef int (THIS *Search)(void *, unsigned, int, int);
typedef int (THIS *Flee)(void *, unsigned, unsigned *, unsigned *);
typedef int (THIS *Follow)(void *, unsigned);
typedef int (THIS *Area)(void *, unsigned, unsigned, unsigned, unsigned, int, unsigned, unsigned);
typedef int (THIS *Aim)(void *, unsigned, int, void *, int);
static unsigned char *active_movement;
static void timed_out(int signal) {
  unsigned buckets=0;
  for (int i=0;i<256;i++) if (U16(active_movement+0x8eb00+i*2)) buckets++;
  // Diagnostic for the original's exhausted-node sentinel loop, not a normal return.
  dprintf(2,"native timeout: open=%u free=%u nonempty-buckets=%u\n",
    U32(active_movement+0x8ed10),U16(active_movement+0x8ed06),buckets);
  _exit(124);
}

static unsigned char *read_file(const char *name) {
  FILE *f = fopen(name, "rb");
  if (!f) { perror(name); exit(1); }
  fseek(f, 0, SEEK_END); long n = ftell(f); rewind(f);
  unsigned char *b = malloc(n);
  if (fread(b, 1, n, f) != (size_t)n) exit(2);
  fclose(f); return b;
}
static uint32_t hash(const unsigned char *p, size_t n) {
  uint32_t h = 2166136261u;
  while (n--) h = (h ^ *p++) * 16777619u;
  return h;
}
int main(int argc, char **argv) {
  if (argc != 4) return 2;
  unsigned char *file = read_file(argv[1]), *input = read_file(argv[2]);
  unsigned char *pe = file + U32(file + 0x3c), *opt = pe + 24;
  void *base = (void *)U32(opt + 28);
  if (base != (void *)0x400000) return 3;
  if (mmap(base, U32(opt + 56), PROT_READ | PROT_WRITE | PROT_EXEC,
           MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED_NOREPLACE, -1, 0) == MAP_FAILED) {
    perror("mmap PE"); return 4;
  }
  unsigned char *section = opt + U16(pe + 20);
  for (int i = 0; i < U16(pe + 6); i++, section += 40)
    memcpy((char *)base + U32(section + 12), file + U32(section + 20), U32(section + 16));
  if (atoi(argv[3])==26) {
    unsigned *h=(unsigned *)input;
    unsigned char *entities=calloc(3,0xd7), *e=entities+0xd7;
    PTR(0x597a24,entities);
    e[0x45]=h[0]; e[0x3f]=h[1]; U16(e+0x50)=h[2]?2:0;
    entities[2*0xd7+0x45]=3; // Dead target: no sound/removal hooks are reached.
    printf("[");
    for (unsigned i=0;i<h[3];i++) {
      ((void (THIS *)(void *,unsigned))0x4e6bf0)(e,1);
      printf("%s[%u,%u]",i?",":"",e[0x45],e[0x3f]);
      if (e[0x45]==0x20) break;
    }
    printf("]\n"); return 0;
  }
  if (atoi(argv[3])==27 || atoi(argv[3])==28) {
    unsigned *h=(unsigned *)input;
    unsigned char *entities=calloc(2,0xd7), *e=entities+0xd7,
      *routes=calloc(9*12,0xc9), *movement=calloc(1,0x8ed20);
    PTR(0x597a24,entities); PTR(0x5964b0,routes); PTR(0x596eb8,movement);
    PTR(e+0x24,calloc(1,907));
    unsigned char *route=routes+(h[4]*12+(h[0]&15))*0xc9;
    route[198]=h[5]; route[199]=h[7]; route[200]=h[6];
    memcpy(route,input+44,198);
    e[0x52]=h[0]; e[0x9f]=h[1]; e[0x4e]=h[2]; e[0x4f]=h[3]; e[0x43]=h[4];
    int result;
    if (atoi(argv[3])==27)
      result=((int (THIS *)(void *,unsigned,int,int,int))0x4dee00)(e,1,h[8],h[9],h[10]);
    else {
      unsigned char order[6]={0,h[2],h[3],0,0,h[0]};
      result=((int (THIS *)(void *,void *))0x4dec50)(e,order);
      e[0x4e]=order[1]; e[0x4f]=order[2];
    }
    printf("{\"result\":%d,\"flags\":%u,\"index\":%u,\"goal\":[%u,%u]}\n",
      result,e[0x52],e[0x9f],e[0x4e],e[0x4f]);
    return 0;
  }
  if (atoi(argv[3]) == 24) {
    unsigned slot=U32(input), ticks=U32(input+4);
    unsigned char *e=input+8, *type=e+0xd7, *wants=type+907;
    PTR(e+0x24,type);
    printf("[");
    for (unsigned tick=0;tick<ticks;tick++) {
      e[slot*6]=(e[slot*6]&15)|(wants[tick]<<4);
      ((void (THIS *)(void *,unsigned))0x4d8290)(e,slot);
      printf("%s[%u,%u]",tick?",":"",e[slot*6]&15,(U16(e+slot*6)>>8)&31);
    }
    printf("]\n"); return 0;
  }
  if (atoi(argv[3]) == 5) {
    unsigned *h=(unsigned *)input;
    unsigned char *p=input+16, *type=p+0xd7;
    PTR(p+0x24,type);
    ((void (__attribute__((fastcall)) *)(void *))0x4f1b30)(p);
    printf("[");
    for (int tick=0;tick<(int)h[1];tick++) {
      int hit=((int (THIS *)(void *,int))0x4f1c30)(p,h[0]);
      printf("%s[%d,%d,%d,%d,%d,%d,%u,%d]",tick?",":"",hit,
        (int16_t)U16(p+0x5a),(int16_t)U16(p+0x5c),(int16_t)U16(p+0x2d),
        (int16_t)U16(p+0x2f),(int16_t)U16(p+0x65),p[0x6d],tick);
      if (hit) break;
    }
    printf("]\n"); return 0;
  }
  if (atoi(argv[3]) == 4) {
    unsigned *h = (unsigned *)input;
    unsigned char *entities=calloc(3,0xd7), *targeting=calloc(1,0x70000);
    unsigned char *a=entities+0xd7, *b=entities+2*0xd7;
    memcpy(a,input+16,0xd7); memcpy(b,input+16+0xd7,0xd7);
    PTR(a+0x24,input+16+2*0xd7); PTR(b+0x24,input+16+2*0xd7+907);
    memcpy(targeting+0x60000,input+16+2*0xd7+1814,16384);
    double random[2]={h[0],0};
    PTR(0x597a24,entities); PTR(0x597d90,targeting); PTR(0x59608c,random);
    PTR(0x596034,calloc(1,0x100000));
    unsigned char aim[6]={b[0x60],b[0x61],0,0,0,0};
    int result=((Aim)0x4d9d00)(a,2,h[1],aim,h[2]);
    printf("{\"result\":%d,\"part0\":%u,\"part1\":%u,\"seed\":%.0f,\"point\":[%u,%u,%u,%u]}\n",
      result,a[0],a[6],random[0],aim[0],aim[1],U16(aim+2),U16(aim+4));
    return 0;
  }
  unsigned *h = (unsigned *)input;
  unsigned width=h[0], height=h[1], sx=h[2], sy=h[3], tx=h[4], ty=h[5], layer=h[6];
  unsigned char *map=calloc(1,0x60000), *movement=calloc(1,0x8ed20),
    *entities=calloc(4096,0xd7), *type=calloc(1,0x390), *world=calloc(1,0x2e590);
  double random[2] = {h[7], 0};
  ((void *(__attribute__((fastcall)) *)(void *))0x4c75c0)(movement);
  PTR(0x597a24, entities); PTR(0x595994, map); PTR(0x5959a0, world);
  PTR(0x59608c, random); PTR(0x596eb8, movement);
  unsigned char *players=calloc(9,0xdd37), *manager=calloc(1,0x2012);
  PTR(manager+4,players); PTR(0x597b38,manager);
  unsigned char *starts=calloc(9,0x88c); PTR(manager,starts);
  U32(starts+0x14)=16; U32(starts+0x18)=8;
  for (int i=0;i<1024;i++) {
    U16(players+0x6ec+i*0x31)=U16(input+40+N*12+i*2);
    U16(players + 0x6ee + i*0x31)=U16(input+40+N*12+2048+i*2);
    players[0x70d+i*0x31]=input[40+N*12+4096+i];
  }
  U32(world+0x2e584)=width; U32(world+0x2e588)=height;
  unsigned char *entity=entities+0xd7;
  PTR(entity+0x24,type); type[0x226]=layer;
  entity[0x60]=entity[0x62]=sx; entity[0x61]=entity[0x63]=sy;
  entity[0x4d]=1; entity[0x4e]=tx; entity[0x4f]=ty;
  U32(entity+0x28)=0x1000; entity[0x2c]=h[9]?8:0;
  U32(movement+0x8ed18)=h[8];
  // Initialise static direction masks from the static occupancy, then install live occupancy.
  memcpy(map+0x40000,input+40,N*2);
  memcpy(map,input+40+N*6,N*4);
  ((void (__attribute__((fastcall)) *)(void *))0x4cb810)(movement);
  if (atoi(argv[3])==7) {
    unsigned *ops=(unsigned *)(input+40+N*12+5120);
    for (unsigned i=0;i<ops[0];i++) {
      unsigned *op=ops+1+i*4;
      ((void (THIS *)(void *,int,int,int))(op[0]?0x4cb930:0x4cb980))(movement,op[2],op[3],op[1]);
    }
    printf("{\"mask\":%u}\n",hash(movement+0xb00,N*2));
    return 0;
  }
  memcpy(map,input+40+N*2,N*4);
  memcpy(movement+0x20b00,input+40+N*10,N*2);
  if (atoi(argv[3])==10 || atoi(argv[3])==11) {
    unsigned char *p=input+40+N*12+5120;
    unsigned count=U32(p); p+=4; U32(manager+0x200a)=2;
    for (unsigned i=0;i<count;i++,p+=4+0xd7+907) {
      unsigned char *e=entities+U32(p)*0xd7;
      memcpy(e,p+4,0xd7); PTR(e+0x24,p+4+0xd7);
      U16(players+e[0x43]*0xdd37+U16(e+0x41)*14+0x252)++;
    }
  }
  if (atoi(argv[3])==8 || atoi(argv[3])==9) {
    int x=tx,y=ty;
    ((void (*)(int *,int *))(atoi(argv[3])==8?0x4fc800:0x4fc660))(&x,&y);
    printf("{\"x\":%d,\"y\":%d}\n",x,y); return 0;
  }
  // Native waypoint free list (0x4c75c0), separate from the search's 4095 nodes.
  U16(movement+0x8ed04)=1;
  for (int i=1;i<8191;i++) U16(movement+0x80b02+i*4)=i+1;
  if (atoi(argv[3])==29) {
    unsigned char *p=input+40+N*12+5120;
    unsigned ticks=U32(p), move_size=U32(p+4), wait_ticks=U32(p+8), redirect_tick=U32(p+12),
      redirect_x=U32(p+16), redirect_y=U32(p+20), stop_tick=U32(p+24); p+=28;
    memcpy(entity,p,0xd7); p+=0xd7;
    memcpy(type,p,907); p+=907; PTR(entity+0x24,type);
    unsigned char *targeting=calloc(1,0x80000);
    memcpy(targeting+0x60000,p,16384); p+=16384;
    PTR(0x597d90,targeting); PTR(0x596034,p+move_size);
    PTR(0x597c3c,calloc(1,0x16264));
    // 0x4c7670's relocation, using the unmodified MOVE payload supplied by the caller.
    memcpy(movement,p+4,0x700);
    PTR(movement+0x8ed00,p+0x704);
    for (unsigned i=0;i<256;i++)
      if (U32(movement+i*4)) U32(movement+i*4)+=(uint32_t)(p+0x704);
    printf("[");
    unsigned waited=0, waiting_cell=0;
    for (unsigned tick=0;tick<ticks;tick++) {
      if (h[9] && tick==h[8]) U16(entity+0x85)=h[9];
      if (tick%3==2) ((void (THIS *)(void *,unsigned))0x4de390)(entity,1);
      if (tick==redirect_tick || tick==stop_tick) {
        entity[0x4e]=tick==stop_tick?entity[0x62]:redirect_x;
        entity[0x4f]=tick==stop_tick?entity[0x63]:redirect_y;
        ((void (THIS *)(void *,unsigned))0x4c78e0)(movement,1);
      }
      if (wait_ticks && entity[0x91]==2 && waited<=wait_ticks) {
        if (!waited) waiting_cell=((unsigned)entity[0x62]*256+entity[0x63])*4;
        unsigned mask=type[0x226]?0xfff:0xfff000, other=type[0x226]?2:0x2000;
        U32(map+waiting_cell)=(U32(map+waiting_cell)&~mask)|(waited<wait_ticks?other:0);
        waited++;
      }
      U32(movement+0x8ed18)=0;
      unsigned result=3;
      if (!U16(entity+0x85)) {
        result=((unsigned char (THIS *)(void *,unsigned))0x4c7930)(movement,1);
        ((void (THIS *)(void *,unsigned))0x4d8290)(entity,0);
      }
      printf("%s[%u,%u,%d,%d,%u,%u,%u,%u,%u,%u,%u,%u,%u,%u]",tick?",":"",
        result,entity[0x91],(int16_t)U16(entity+0x2d),(int16_t)U16(entity+0x2f),
        entity[0]&15,entity[0]>>4,(U16(entity)>>8)&31,U16(entity+0x8f),
        entity[0x60],entity[0x61],entity[0x62],entity[0x63],!!(U32(entity+0x28)&0x800),U16(entity+0x85));
      if (result<3 || result==5) break;
    }
    printf("]\n"); return 0;
  }
  if (atoi(argv[3])==23 || atoi(argv[3])==25 || (atoi(argv[3])>=30 && atoi(argv[3])<=63)) {
    unsigned char *p=input+40+N*12+5120;
    unsigned count=U32(p), pick=U32(p+4), guard_size=U32(p+8); p+=12;
    unsigned char *types=calloc(384,907); PTR(0x595ab4,types);
    for (unsigned i=0;i<count;i++,p+=4+0xd7+907) {
      unsigned char *e=entities+U32(p)*0xd7;
      memcpy(e,p+4,0xd7); PTR(e+0x24,p+4+0xd7);
      memcpy(types+U16(e+0x41)*907,p+4+0xd7,907);
    }
    unsigned char *targeting=calloc(1,0x80000);
    memcpy(targeting+0x60000,p,16384);
    // 0x4f3400 relocates GUARD_MSK's original counts and ordered offset lists.
    memcpy(targeting+0x68446,p+0x4004,0x120);
    for (unsigned i=0;i<144;i++) PTR(targeting+0x68206+i*4,p+0x4364+U32(p+0x4124+i*4));
    U16(targeting+0x66200+2)=pick; PTR(0x597d90,targeting);
    PTR(0x596034,p+guard_size);
    PTR(0x597c3c,calloc(1,0x16264));
    PTR(0x596ed8,calloc(1,0x70000)); // No AI callbacks for human fixture players.
    PTR(0x595bc0,calloc(1,0x5000)); // Fast-construction cheat disabled.
    unsigned char *credits=calloc(1,0x200); PTR(0x59571c,credits);
    U32(starts+0x10)=h[8];
    for (unsigned i=0;i<9;i++) starts[i*0x88c+0x44+i]=2;
    if (atoi(argv[3])==63) {
      unsigned char *queue=*(unsigned char **)0x597c3c;
      U32(queue+0x1624c)=1;
      for (unsigned i=1;i<512;i++) U16(queue+i*10+8)=i+1;
      PTR(0x5964b0,p+guard_size+0x4b00+9*256*6);
      ((void (THIS *)(void *,unsigned))0x4df110)(entity,1);
      printf("[");
      unsigned head=U32(queue+0x16244), n=0;
      while (head && n<255) {
        unsigned char *cmd=queue+head*10;
        printf("%s[%u,%u,%u,%u,%u]",n++?",":"",cmd[0]&127,cmd[1],cmd[2],U16(cmd+3),cmd[5]);
        head=U16(cmd+8);
      }
      printf("]\n"); return 0;
    }
    if (atoi(argv[3])==61) {
      unsigned *ops=(unsigned *)(p+guard_size+0x4b00+9*256*6), count=*ops++;
      printf("[");
      for (unsigned i=0;i<count;i++,ops+=5) {
        ((void (THIS *)(void *,unsigned,unsigned,unsigned,unsigned,unsigned))
          (ops[4]?0x4cba00:0x4cbad0))(movement,ops[0],ops[1],ops[2],ops[3],10);
        printf("%s%u",i?",":"",hash(movement+0x20b00,2*N));
      }
      printf("]\n"); return 0;
    }
    if (atoi(argv[3])==62) {
      entity[0x40]=255; U16(entity)=0x2000; U16(entity+2)=15; U16(entity+4)=2;
      printf("[");
      for (unsigned i=0;i<100;i++) {
        if (U16(entity+4)&8) break;
        ((void (THIS *)(void *,unsigned))0x4d8390)(entity,0);
        printf("%s%u",i?",":"",U16(entity+4));
      }
      printf("]\n"); return 0;
    }
    if (atoi(argv[3])==60) {
      unsigned char *audio=calloc(1,0x1800), *constants=calloc(1,0x600),
        *effects=calloc(1,0x2014), *view=calloc(1,0x81000), *fx=entities+4*0xd7;
      PTR(0x597b34,audio); PTR(0x596ed0,&constants); PTR(0x5962a8,effects); PTR(0x596074,view);
      U32(starts+0x10)=7; U32(manager+0x200a)=4; U32(manager+0x200e)=8;
      U16(effects+0x2004)=4; U16(effects+0x2006)=h[9]?4:5; U16(effects+8)=5;
      if (h[8]==4) {
        unsigned char order[6]={0x52,0,0,2,0,255};
        printf("%u\n",((unsigned (*)(unsigned,void *))0x407860)(1,order)); return 0;
      }
      if (h[8]==5) {
        unsigned char *move_data=p+guard_size+0x4b00+9*256*6;
        memcpy(movement,move_data+4,0x700); PTR(movement+0x8ed00,move_data+0x704);
        for (unsigned i=0;i<256;i++)
          if (U32(movement+i*4)) U32(movement+i*4)+=(uint32_t)(move_data+0x704);
        U32(entity+0x28)&=~0xc000; entity[0x2c]|=8;
        printf("[");
        for (unsigned tick=1;tick<=1500;tick++) {
          U32(movement+0x8ed18)=0;
          if (entity[0x66]) entity[0x66]--;
          if (tick%3==0) ((void (THIS *)(void *,unsigned))0x4de390)(entity,1);
          if (!U16(entity+0x85)) {
            int ready=((int (*)(unsigned,int,unsigned,int))0x405700)(1,0,0,tick);
            if (ready && entity[0x45]==0x45) ((void (THIS *)(void *,unsigned,unsigned))0x4ec410)(entity,1,2);
            ((void (THIS *)(void *,unsigned))0x4d8290)(entity,0);
            ((void (THIS *)(void *,unsigned))0x4d8290)(entity,1);
          }
          printf("%s[%u,%u,%u,%d,%d,%u,%u,%u,%u,%u,%u,%u,%u,%u,%u,%u,%.0f]",tick>1?",":"",
            entity[0x45],entity[0x4e],entity[0x4f],S16(entity+0x2d),S16(entity+0x2f),
            entity[0]&15,entity[6]&15,entity[0x91],entity[0x59],entity[0x60],entity[0x61],
            entity[0x62],entity[0x63],U16(entity+0x85),U32(entity+0x5c),entity[0x66],random[0]);
          if (entity[0x45]!=0x45) break;
        }
        printf("]\n"); return 0;
      }
      int result=-1;
      if (h[8]==0) result=((int (*)(unsigned))0x40b1a0)(1);
      else ((void (THIS *)(void *,unsigned,unsigned))0x4ec410)(entity,1,2);
      printf("[%d,%u,%u,%u,%u,%u,%u,%u,%u,%.0f,%u",result,
        entity[0x45],entity[0x4e],entity[0x4f],entity[6]&15,entity[6]>>4,
        U32(entity+0x5c),entity[0x66],entity[0x2c]&1,random[0],!!U16(effects+0x2002));
      if (U16(effects+0x2002)) printf(",%u,%u,%u,%u,%d,%d,%d,%d,%d,%d",U16(fx+0x41),
        U16(fx+0x55),fx[0x57],fx[0x58],S16(fx+0x5a),S16(fx+0x5c),
        S16(fx+0x5e),S16(fx+0x60),S16(fx+0x2d),S16(fx+0x2f));
      printf("]\n"); return 0;
    }
    if (atoi(argv[3])==59) {
      unsigned char *audio=calloc(1,0x1800), *constants=calloc(1,0x600),
        *effects=calloc(1,0x2014), *view=calloc(1,0x81000), *grid=calloc(1,0x9000),
        *b=entities+2*0xd7, *fx=entities+4*0xd7;
      unsigned *power=(unsigned *)(p+guard_size+0x4b00+9*256*6);
      PTR(0x597b34,audio); PTR(0x596ed0,&constants); PTR(0x5962a8,effects);
      PTR(0x596074,view); PTR(0x5959a8,grid);
      U32(starts+0x10)=7; // Observer: alarm UI is tested separately in the port.
      grid[0xe82]=power[0]; U16(grid+0x6e84)=power[1];
      U32(grid+0x680+power[0]*4)=power[2]; U32(grid+0xa80+power[0]*4)=power[3];
      U32(manager+0x200a)=4; U32(manager+0x200e)=8;
      U16(effects+0x2004)=4; U16(effects+0x2006)=5; U16(effects+8)=5;
      if (entity[0x45]==0x44) {
        memcpy(fx,entities+3*0xd7,0xd7);
        U16(effects+0x2002)=4; U16(effects+0x2004)=5; U16(effects+8)=0; U32(effects+0x2010)=1;
      }
      if (h[8]==5) {
        unsigned char *move_data=(unsigned char *)(power+4);
        memcpy(movement,move_data+4,0x700); PTR(movement+0x8ed00,move_data+0x704);
        for (unsigned i=0;i<256;i++)
          if (U32(movement+i*4)) U32(movement+i*4)+=(uint32_t)(move_data+0x704);
        U32(entity+0x28)&=~0xc000; entity[0x2c]|=8;
        printf("[");
        for (unsigned tick=1;tick<=1500;tick++) {
          U32(movement+0x8ed18)=0;
          if (tick%3==0) ((void (THIS *)(void *,unsigned))0x4de390)(entity,1);
          if (!U16(entity+0x85)) {
            int ready=((int (*)(unsigned,int,unsigned,int))0x405700)(1,0,0,tick);
            if (ready && entity[0x45]==0x43) ((void (THIS *)(void *,unsigned))0x4eba40)(entity,1);
            ((void (THIS *)(void *,unsigned))0x4d8290)(entity,0);
          }
          printf("%s[%u,%u,%u,%d,%d,%u,%u,%u,%u,%u,%u,%u,%u,%u,%u,%u]",tick>1?",":"",
            entity[0x45],entity[0x4e],entity[0x4f],S16(entity+0x2d),S16(entity+0x2f),
            entity[0]&15,entity[0]>>4,entity[0x91],entity[0x59],entity[0x60],entity[0x61],
            entity[0x62],entity[0x63],U16(entity+0x85),b[0xba],!!U16(entity+0xa0));
          if (entity[0x45]!=0x43) break;
        }
        printf("]\n"); return 0;
      }
      int result=-1;
      if (h[8]==4) {
        unsigned char order[6]={0x51,0,0,2,0,255};
        printf("%u\n",((unsigned (*)(unsigned,void *))0x407860)(1,order)); return 0;
      }
      if (h[8]==0) result=((int (*)(unsigned))0x40b1a0)(1);
      else if (h[8]==1) ((void (THIS *)(void *,unsigned))0x4eba40)(entity,1);
      else if (h[8]==2) ((void (__attribute__((fastcall)) *)(void *,unsigned,unsigned))0x4ebb40)(entity,0,1);
      else if (h[8]==3) {
        unsigned char order[6]={1,entity[0x62],entity[0x63],0,0,255};
        ((void (*)(unsigned,void *))0x40c550)(1,order);
      }
      unsigned effect=U16(entity+0xa0);
      printf("[%d,%u,%u,%u,%u,%u,%u,%u,%u,%u,%u,%d,%d,%u,%u,%.0f]\n",result,
        entity[0x45],entity[0x4e],entity[0x4f],entity[0]&15,entity[0]>>4,b[0xba],
        U32(entity+0x5c),!!effect,U32(grid+0xa80+power[0]*4),U16(grid+0x6e84),
        effect?S16(fx+0x2d):0,effect?S16(fx+0x2f):0,
        effect?U16(fx+2):0,effect?U16(fx+8):0,random[0]);
      return 0;
    }
    if (atoi(argv[3])==58) {
      unsigned char *audio=calloc(1,0x1800), *constants=calloc(1,0x600),
        *effects=calloc(1,0x2014);
      PTR(0x597b34,audio); PTR(0x596ed0,&constants); PTR(0x5962a8,effects);
      U32(manager+0x200a)=2; U32(manager+0x200e)=8;
      int result=-1;
      if (h[8]==5) {
        unsigned char *move_data=p+guard_size+0x4b00+9*256*6;
        memcpy(movement,move_data+4,0x700);
        PTR(movement+0x8ed00,move_data+0x704);
        for (unsigned i=0;i<256;i++)
          if (U32(movement+i*4)) U32(movement+i*4)+=(uint32_t)(move_data+0x704);
        U32(entity+0x28)&=~0xc000; entity[0x2c]|=8;
        printf("[");
        for (unsigned tick=1;tick<=1500;tick++) {
          U32(movement+0x8ed18)=0;
          if (tick%3==0) {
            ((void (__attribute__((fastcall)) *)(void *))0x4e7d30)(entity);
            ((void (THIS *)(void *,unsigned))0x4de390)(entity,1);
          }
          if (!U16(entity+0x85)) {
            ((int (*)(unsigned,int,unsigned,int))0x405700)(1,0,0,tick);
            ((void (THIS *)(void *,unsigned))0x4d8290)(entity,0);
          }
          printf("%s[%u,%u,%u,%u,%u,%u,%u,%u,%u,%u,%d,%d,%u,%u,%u,%u,%u,%u,%u,%u,%u]",
            tick>1?",":"",entity[0x4d]==0x1b,entity[0x45],entity[0x4e],entity[0x4f],
            entity[0xb1],entity[0xb2],entity[0xb3],U32(entity+0xb4),!!(U32(entity+0x28)&0x80000),
            !!(U32(entity+0x28)&0x40000),S16(entity+0x2d),S16(entity+0x2f),
            entity[0]&15,entity[0]>>4,entity[0x91],entity[0x59],entity[0x60],entity[0x61],
            entity[0x62],entity[0x63],U16(entity+0x85));
          if (entity[0x4d]!=0x1b) break;
        }
        printf("]\n"); return 0;
      }
      if (h[8]==4) {
        unsigned char order[6]={0x1b,entity[0x4e],entity[0x4f],0,0,255};
        printf("%u\n",((unsigned (*)(unsigned,void *))0x407860)(1,order)); return 0;
      }
      if (h[8]==1) ((void (__attribute__((fastcall)) *)(void *))0x4e7d30)(entity);
      else if (h[8]==2) {
        unsigned char order[6]={1,entity[0x62],entity[0x63],0,0,255};
        ((void (*)(unsigned,void *))0x40c550)(1,order);
      } else if (h[8]==3) {
        U16(effects+0x2004)=3; U16(effects+0x2006)=4; U16(effects+6)=4;
        ((void (THIS *)(void *,unsigned))0x4e7c40)(entity,1);
        unsigned char *p=entities+3*0xd7;
        printf("[%d,%d,%d,%d,%u,%u,%u,%u,%u,%d,%d,%.0f]\n",
          S16(p+0x5a),S16(p+0x5c),S16(p+0x5e),S16(p+0x60),p[0x57],p[0x58],
          U16(p+0x55),p[0x59],p[0]&15,S16(p+0x2d),S16(p+0x2f),random[0]);
        return 0;
      } else result=((int (*)(unsigned))0x40b1a0)(1);
      printf("[%d,%u,%u,%u,%u,%u,%u,%u,%u,%u]\n",result,entity[0x45],
        entity[0x4e],entity[0x4f],entity[0xb1],entity[0xb2],entity[0xb3],U32(entity+0xb4),
        !!(U32(entity+0x28)&0x80000),!!(U32(entity+0x28)&0x40000));
      return 0;
    }
    if (atoi(argv[3])>=54 && atoi(argv[3])<=57) {
      unsigned char *audio=calloc(1,0x1800), *constants=calloc(1,0x600),
        *view=calloc(1,0x81000), *effects=calloc(1,0x2014);
      PTR(0x597b34,audio); PTR(0x596ed0,&constants);
      PTR(0x596074,view); PTR(0x5962a8,effects);
      unsigned cell=(15*256+15)*4;
      if (atoi(argv[3])==55) {
        U16(effects+0x2004)=3; U16(effects+0x2006)=4; U16(effects+6)=4;
        uint16_t args[16]={0};
        args[1]=args[10]=U16(entity+0x41); args[2]=15|(15<<8); args[3]=4;
        args[6]=args[8]=15*48+24; args[7]=args[9]=15*24+12; args[13]=entity[0x43];
        unsigned id=((uint16_t (THIS *)(void *,void *))0x4d53d0)(effects,args);
        unsigned char *m=entities+id*0xd7;
        printf("[%u,%u,%u,%u,%.0f]\n",id!=0,U32(map+cell)&0x60000000,U16(m+0x6b),U32(m+0x4d),random[0]);
        return 0;
      }
      U16(effects+0x2002)=1; U16(effects+0x2004)=3; U16(effects+0x2006)=3; U32(effects+0x2010)=1;
      if (atoi(argv[3])==56) {
        entity[0x51]=h[8]; U32(entity+0x4d)=h[9];
        printf("[");
        for (unsigned tick=0;tick<80;tick++) {
          ((void (THIS *)(void *,unsigned))0x4f1510)(entity,1);
          printf("%s[%u,%u,%u]",tick?",":"",U16(effects+0x2002)==1,U32(entity+0x4d),entity[0x51]);
          if (U16(effects+0x2002)!=1) break;
        }
        printf("]\n"); return 0;
      }
      entity[0x57]=15; entity[0x58]=15;
      U16(entity+0x6b)=((unsigned char *)(*(void **)0x596034))[29*75+44];
      U32(players+entity[0x43]*0xdd37+0xdcb2)=1;
      unsigned char *u=entities+2*0xd7;
      if (U16(u+0x41)>=54 && U16(u+0x41)<=62) u[0x45]=U16(u+0x41)==62?0x4b:0x4c;
      if (atoi(argv[3])==57) {
        U32(manager+0x200a)=2; U32(manager+0x200e)=7;
        U16(entity+0x51)=0; // Mine has no source attacker (overlays the unit's order fields).
        U16(entity+0x55)=h[8]; entity[0x59]=4; U16(entity+0x6b)=0;
        u[0x9c]=100;
        ((void (THIS *)(void *,unsigned))0x4f24e0)(entity,1);
        printf("[%u,%u,%u,%u,%u]\n",U16(effects+0x2002)==1,U16(u+0x5a),U16(entity+0x6b),U32(map+cell)&0x60000000,U32(players+entity[0x43]*0xdd37+0xdcb2));
        return 0;
      }
      ((void (THIS *)(void *,unsigned))0x4f2940)(entity,1);
      printf("[%u,%u,%u,%u]\n",U16(effects+0x2002)==1,U16(u+0x85),U32(map+cell)&0x60000000,U32(players+entity[0x43]*0xdd37+0xdcb2));
      return 0;
    }
    if (atoi(argv[3])==52) {
      printf("[");
      for (unsigned tick=0;tick<40;tick++) {
        ((void (THIS *)(void *,unsigned))0x4de390)(entity,1);
        printf("%s%u",tick?",":"",U16(entity+0x85));
      }
      printf("]\n"); return 0;
    }
    if (atoi(argv[3])==53) {
      U32(manager+0x200a)=2; U32(manager+0x200e)=8;
      printf("[");
      for (unsigned tick=1;tick<=60;tick++) {
        if (h[9] && tick==7) U16(entity+0x85)=17;
        if (tick%3==0) {
          ((void (THIS *)(void *,unsigned))0x4de390)(entity,1);
          if (!U16(entity+0x85)) ((void (THIS *)(void *,unsigned))0x4e5e90)(entity,1);
        }
        if (entity[0x66]) entity[0x66]--;
        if (entity[0x67]) entity[0x67]--;
        if (!U16(entity+0x85)) {
          ((void (THIS *)(void *,unsigned))0x4e6160)(entity,1);
          ((void (THIS *)(void *,unsigned))0x4d8290)(entity,0);
          ((void (THIS *)(void *,unsigned))0x4d8390)(entity,1);
        }
        printf("%s[%u,%u,%u,%u,%u,%u,%u,%u,%u,%u]",tick>1?",":"",U16(entity+0x85),
          entity[0x45],entity[0]&15,entity[0]>>4,(U16(entity)>>8)&31,U16(entity+8),U16(entity+0xa4),
          U32(starts+0x10)+U32(credits),entity[0x66],entity[0x67]);
        if (entity[0x45]==0x56 && (entity[8]&8)) break;
      }
      printf("]\n"); return 0;
    }
    if (atoi(argv[3])>=49 && atoi(argv[3])<=51) {
      U32(manager+0x200a)=2; U32(manager+0x200e)=8;
      if (atoi(argv[3])==49) {
        U32(players+entity[0x43]*0xdd37+0xdcb2)=h[8];
        printf("%d\n",((int (*)(unsigned))0x40b1a0)(1)); return 0;
      }
      if (atoi(argv[3])==51) {
        unsigned char order[6]={h[9]?4:1,entity[0x62],entity[0x63],0,0,255};
        ((void (*)(unsigned,void *))0x40c550)(1,order);
        printf("[%u,%u,%u,%u]\n",U16(entity+0xa4),U32(credits),
          !!(U16(entity)&0x2000),!!(U16(entity+6)&0x2000)); return 0;
      }
      printf("[");
      for (unsigned tick=1;tick<=900;tick++) {
        if (!U16(entity+0x85)) {
          if (tick%3==0) ((void (THIS *)(void *,unsigned))0x4e5e90)(entity,1);
          if (entity[0x4d]==0x5c) ((void (THIS *)(void *,unsigned))0x4e6160)(entity,1);
          ((void (THIS *)(void *,unsigned))0x4d8290)(entity,0);
          ((void (THIS *)(void *,unsigned))0x4d8390)(entity,1);
        }
        printf("%s[%u,%u,%u,%u,%u,%u,%u,%u,%u]",tick>1?",":"",entity[0x4d],entity[0x45],
          entity[0]&15,entity[0]>>4,(U16(entity)>>8)&31,U16(entity+8),U16(entity+0xa4),
          U32(starts+0x10)+U32(credits),entity[0x40]);
        if (entity[0x4d]!=0x5c || (entity[0x45]==0x56 && (entity[8]&8))) break;
      }
      printf("]\n"); return 0;
    }
    if (atoi(argv[3])>=46 && atoi(argv[3])<=48) {
      U32(manager+0x200a)=2; U32(manager+0x200e)=8;
      if (atoi(argv[3])==46) {
        U32(players+entity[0x43]*0xdd37+0xdcb2)=h[8];
        int result=((int (*)(unsigned))0x40b1a0)(1);
        printf("[%d,%u,%u,%u,%u]\n",result,entity[0x4e],entity[0x4f],U16(entity+0xa2),U16(entity+0xa4));
        return 0;
      }
      if (atoi(argv[3])==48) {
        unsigned char order[6]={h[9]?4:1,entity[0x62],entity[0x63],0,0,255};
        ((void (*)(unsigned,void *))0x40c550)(1,order);
        printf("[%u,%u]\n",U16(entity+0xa4),U32(credits)); return 0;
      }
      // Exhaust the effect pool and disable audio, as for transport actions.
      unsigned char *audio=calloc(1,0x1800), *constants=calloc(1,0x600), *effects=calloc(1,0x2014);
      PTR(0x597b34,audio); PTR(0x596ed0,&constants); PTR(0x5962a8,effects);
      unsigned index=U16(entity+0xa2);
      printf("[");
      for (unsigned tick=0;tick<120;tick++) {
        if (!U16(entity+0x85)) ((void (THIS *)(void *,unsigned))0x4e5bf0)(entity,1);
        printf("%s[%u,%u,%u,%u,%u]",tick?",":"",entity[0x4d],U16(entity+0xa2),
          U16(entity+0xa4),U32(starts+0x10)+U32(credits),U32(players+0xdcb2));
        if (U16(entity+0xa2)!=index || entity[0x4d]!=0x1e) break;
      }
      printf("]\n"); return 0;
    }
    if (atoi(argv[3])==45) {
      // Synthetic observer player: suppress the local refund message without
      // modifying the original routine or reaching its UI/platform dependencies.
      U32(manager+0x200a)=2; U32(manager+0x200e)=8;
      unsigned char *target=entities+U16(entity+0xa2)*0xd7;
      unsigned char order[6]={1,entity[0x62],entity[0x63],0,0,255};
      ((void (*)(unsigned,void *))0x40c550)(1,order);
      printf("[%u,%u,%u,%u,%u,%u,%u,%u,%u,%u,%u]\n",target[0x45],
        !!(U32(target+0x28)&0x1000000),U32(target+0xa9),U32(target+0xad),
        target[0xb3],target[0xb2],U32(credits),U32(credits+4),
        !!(U16(entity)&0x2000),!!(U16(entity+6)&0x2000),!!(U32(target+0x28)&8));
      return 0;
    }
    if (atoi(argv[3])==44) {
      // Sound is disabled and the effect pool is exhausted, so the unchanged
      // handlers exercise removal/restoration without reaching platform APIs.
      unsigned char *audio=calloc(1,0x1800), *constants=calloc(1,0x600),
        *view=calloc(1,0x81000), *effects=calloc(1,0x2014);
      PTR(0x597b34,audio); PTR(0x596ed0,&constants);
      PTR(0x596074,view); PTR(0x5962a8,effects);
      unsigned char *u=entities+2*0xd7;
      printf("[");
      for (unsigned tick=0;tick<h[8];tick++) {
        int action=((int (*)(unsigned,int,unsigned,int))0x405700)(1,0,0,1);
        if (action) {
          unsigned state=entity[0x45];
          if (state>=0x20 && state<=0x22) ((void (THIS *)(void *,unsigned))0x4e6bf0)(entity,1);
          if (state>=0x24 && state<=0x26) ((void (THIS *)(void *,unsigned))0x4e6f10)(entity,1);
          if (state==0x3c || state==0x51) ((void (THIS *)(void *,unsigned))0x4e7460)(entity,1);
          if (state==0x3e) ((void (THIS *)(void *,unsigned))0x4e7660)(entity,1);
        }
        unsigned dock=((unsigned)entity[0x60]*256+entity[0x61]+2)*4;
        printf("%s[%u,%u,%u,%u,%u,%u,%u,%u,%u,%u,%u,%u,%u,%u,%d,%d,%u]",tick?",":"",
          entity[0x45],entity[0x4d],U16(entity+0x50),entity[0x3f],!!(U32(entity+0x28)&8),
          U16(entity+0xac),entity[0xae]?U16(entity+0xa0):0,entity[0xae],u[0x45],u[0x4d],
          !!(U32(u+0x28)&8),!!(U32(u+0x28)&0x400),u[0x60],u[0x61],
          (int16_t)U16(u+0x2d),(int16_t)U16(u+0x2f),!!(U32(map+dock)&0x4000000));
        if (entity[0x4d]==1) break;
      }
      printf("]\n"); return 0;
    }
    if (atoi(argv[3])==42 || atoi(argv[3])==43) {
      unsigned partner=U16(entity+0x50);
      int result=0;
      if (atoi(argv[3])==43) {
        unsigned char order[6]={1,entity[0x62],entity[0x63],0,0,255};
        ((void (*)(unsigned,void *))0x40c550)(1,order);
        ((void (__attribute__((fastcall)) *)(unsigned,unsigned,unsigned,void *))0x40d140)(0,0,1,order);
      } else result=((int (*)(unsigned))0x40b1a0)(1);
      printf("{\"result\":%d,\"units\":[",result);
      for (unsigned i=0;i<2;i++) {
        unsigned char *e=entities+(i?partner:1)*0xd7;
        printf("%s[%u,%u,%u,%u,%u,%u,%u]",i?",":"",e[0x4d],e[0x45],U16(e+0x50),e[0x4e],e[0x4f],e[0x59],!!(U32(e+0x28)&8));
      }
      printf("]}\n"); return 0;
    }
    if (atoi(argv[3])==36 || atoi(argv[3])==37) {
      unsigned char *target=entities+U16(entity+0xa2)*0xd7;
      printf("[");
      for (unsigned tick=0;tick<20;tick++) {
        if (atoi(argv[3])==36) ((void (THIS *)(void *,unsigned))0x4e38c0)(entity,1);
        else ((void (THIS *)(void *,unsigned))0x4e1210)(target,2);
        printf("%s[%u,%u,%u]",tick?",":"",U16(target+0x5a),U32(target+0xa9),U32(target+0xad));
      }
      printf("]\n"); return 0;
    }
    if (atoi(argv[3])==38 || atoi(argv[3])==39 || atoi(argv[3])==41) {
      unsigned char *target=entities+U16(entity+0xa2)*0xd7;
      printf("[");
      for (unsigned tick=0;tick<20;tick++) {
        if (atoi(argv[3])==41) ((void (THIS *)(void *,unsigned))0x4e1e20)(target,2);
        else ((void (__attribute__((fastcall)) *)(void *))(atoi(argv[3])==38?0x4e5030:0x4e5810))(entity);
        printf("%s[%u,%u,%u]",tick?",":"",U16(target+0x5a),U32(target+0xa9),U32(starts+0x10)+U32(credits));
      }
      printf("]\n"); return 0;
    }
    if (atoi(argv[3])==35 || atoi(argv[3])==40) {
      printf("[");
      for (unsigned tick=0;tick<200;tick++) {
        if (atoi(argv[3])==35) ((void (__attribute__((fastcall)) *)(void *))0x4e4d50)(entity);
        else ((void (THIS *)(void *,unsigned))0x4e53a0)(entity,1);
        ((void (THIS *)(void *,unsigned))0x4d8290)(entity,0);
        printf("%s[%u,%u,%u,%u,%u,%u]",tick?",":"",entity[0x45],entity[0x4d],entity[0]&15,
          entity[0]>>4,(U16(entity)>>8)&31,entity[8]&15);
        if (entity[0x45]==0xb || entity[0x45]==0xe || entity[0x45]==0x10) break;
      }
      printf("]\n"); return 0;
    }
    if (atoi(argv[3])==33 || atoi(argv[3])==34) {
      int unload=atoi(argv[3])==34;
      unsigned target=U16(entity+(unload?0x50:0xac));
      printf("[");
      for (unsigned tick=0;tick<200;tick++) {
        ((void (THIS *)(void *,unsigned))(unload?0x4e6990:0x4e6470))(entity,1);
        ((void (THIS *)(void *,unsigned))0x4d8290)(entity,0);
        printf("%s[%u,%u,%u,%u,%u]",tick?",":"",entity[0x45],entity[0]&15,entity[0]>>4,
          (U16(entity)>>8)&31,entities[target*0xd7+0xce]);
        if (entity[0x45]==(unload?0x17:0x13)) break;
      }
      printf("]\n"); return 0;
    }
    if (atoi(argv[3])==32) {
      unsigned result=((unsigned (THIS *)(void *,int,int))0x4e6790)(entity,tx,ty);
      printf("%u\n",result); return 0;
    }
    if (atoi(argv[3])==31) {
      ((void (*)(unsigned))0x405fd0)(1);
      printf("[%u,%u]\n",entity[0x64],entity[0x65]);
      return 0;
    }
    if (atoi(argv[3])==30) {
      int result=((int (*)(unsigned,int,unsigned,int))0x405700)(1,0,0,1);
      printf("{\"result\":%d,\"status\":%u,\"seed\":%.0f}\n",result,entity[0x59],random[0]);
      return 0;
    }
    int result=atoi(argv[3])==23?((int (*)(unsigned))0x40b1a0)(1):
      ((int (*)(unsigned))0x41cb40)(1)&255;
    printf("{\"result\":%d,\"goal\":[%u,%u],\"target\":%u,\"order\":%u,\"state\":%u,\"source\":%u}\n",
      result,entity[0x4e],entity[0x4f],U16(entity+0x50),entity[0x4d],entity[0x45],U16(entity+0xac));
    return 0;
  }
  if (atoi(argv[3])>=20 && atoi(argv[3])<=22) {
    unsigned *h=(unsigned *)(input+40+N*12+5120);
    entity[0x45]=h[0]; entity[0x47]=h[1]; entity[0x2c]=h[2];
    U32(entity+0x28)=h[3]?0x40000:0;
    U16(entity+0x6d)=h[4]; entity[0x59]=h[5]; entity[0x52]=0xff;
    entity[0x92]=8; entity[0x93]=8;
    unsigned char *targeting=calloc(1,0x70000);
    memcpy(targeting+0x60000,(unsigned char *)(h+6),16384);
    U16(targeting+0x66200+2)=h[4]; PTR(0x597d90,targeting);
    int result=0;
    if (atoi(argv[3])==20) ((void (THIS *)(void *,unsigned))0x4de950)(entity,1);
    else if (atoi(argv[3])==21) ((void (THIS *)(void *,unsigned))0x4dea80)(entity,1);
    else result=((int (*)(unsigned))0x41ad50)(1);
    printf("{\"result\":%d,\"state\":%u,\"ticks\":%u,\"fired\":%u,\"interrupted\":%u,\"goal\":[%u,%u],\"origin\":[%u,%u]}\n",
      result,entity[0x45],entity[0x47],entity[0x2c]&1,!!(U32(entity+0x28)&0x40000),entity[0x4e],entity[0x4f],entity[0x92],entity[0x93]);
    return 0;
  }
  int mode=atoi(argv[3]), result;
  active_movement=movement; signal(SIGALRM,timed_out); alarm(3);
  unsigned x=tx,y=ty;
  if (mode==0) result=((Search)0x4c9c70)(movement,1,tx,ty);
  else if (mode==1) result=((Flee)0x4cb170)(movement,1,&x,&y);
  else if (mode==2) result=((Search)0x4c99d0)(movement,1,tx,ty);
  else if (mode==3) result=((Follow)0x4c8fa0)(movement,1);
  else if (mode==6) {
    entity[0x4e]=sx; entity[0x4f]=sy;
    result=((int (*)(unsigned))0x41aec0)(1);
    x=entity[0x4e]; y=entity[0x4f];
  }
  else result=((Area)0x4ca1a0)(movement,mode==15?0:1,mode-10,tx,ty,(int)h[9],sx,sy);
  printf("{\"result\":%d,\"x\":%u,\"y\":%u,\"seed\":%.0f,\"budget\":%u,\"cur\":%u,\"hash\":%u,\"quads\":%u,\"waypoints\":[",
    result,x,y,random[0],U32(movement+0x8ed18),U32(movement+0x8ed08),hash(movement+0x40b00,N*4),hash(movement+0x700,1024));
  unsigned head=U16(movement+0x88b02),count=0;
  while (head && count++<8192) {
    unsigned char *p=movement+0x80b00+head*4;
    printf("%s[%u,%u]",count==1?"":",",p[0],p[1]); head=U16(p+2);
  }
  printf("],\"mask\":%u}\n",hash(movement+0xb00,N*2));
  return 0;
}
