#include "../../firmware/deteksi_gas_web/alarm.h"
#include <cassert>
int main(){
 for(int mask=1;mask<4;mask++){
  Alarm a;
  a.sample(mask&1,mask&2);
  assert(a.pending==mask);
  a.sample(false,false); assert(!a.active && a.pending==mask);
  a.acknowledge();assert(!a.pending&&!a.muted());
  a.sample(mask&1,mask&2);a.acknowledge();
  a.sample(mask&1,mask&2);assert(a.muted()&&!a.pending);
  a.sample(true,true);assert(a.pending==(3^mask));
  a.resume();assert(a.pending==3);
 }
}
