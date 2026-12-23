#pragma once
#include <stdint.h>
// Bit 0 = gas, bit 1 = flame. Sensor state and acknowledgement are independent.
struct Alarm {
 uint8_t active=0, pending=0;
 void sample(bool gas,bool flame){
   uint8_t current=(gas?1:0)|(flame?2:0);
   pending |= current & ~active;
   active=current;
 }
 void acknowledge(){pending=0;}
 void resume(){pending=active;}
 bool muted()const{return active&&!pending;}
};
