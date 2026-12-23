"""Compile real sensor decision code with a simulated clock and ADC."""
from pathlib import Path
import subprocess,tempfile
root=Path('firmware/deteksi_gas_web')
ino=(root/'deteksi_gas_web.ino').read_text()
guard=(root/'guard.h').read_text()
src='''
#include <algorithm>
#include <cassert>
#include "alarm.h"
using namespace std;
uint32_t now=1000;
uint32_t millis(){return now;}
Alarm audible;
''' +guard[guard.index('struct Settings'):guard.index('std::atomic')] +ino[ino.index('#define GAS_MARGIN'):ino.index('// Mode setup Wi-Fi')] +'''
int raw=161,flame=4095,gasBaseline=161,gasValue,apiValue,gasDelta,progress;
int readAverage(int,int){return raw;}
int bacaApi(){return flame;}
bool warmup,gasAktif,apiAktif,bahaya,trial,modeSetup,valveManual,abortUpdate,buzzerMuted;
bool gasEnabled=true,flameEnabled=true;
uint32_t apiClearSince,gasClearSince,apiTriggerSince;
const unsigned long API_TRIGGER_MS=150;
const int PIN_GAS=34;
''' +ino[ino.index('bool readyGuard()'):ino.index('bool kalibrasiUlang(const char* sumber,int manual){')] +'''
bool closeCommand(){
''' +ino[ino.index('  bool valveTutup = bahaya'):ino.index('  setRelay(!valveTutup);')] +'''
 return valveTutup;
}
void sample(){
''' +ino[ino.index('  gasValue = gasEnabled ? readAverage'):ino.index('void kendalikanKeluaran()')] +'''
int main(){
 assert(cfg.valid(161)&&cfg.limit(161)==311);
 for(int i=0;i<60;i++){now+=500;sample();}
 assert(samples.stable(161));
 assert(readyGuard());
 valveManual=true;assert(closeCommand()&&readyGuard());
 valveManual=false;assert(!closeCommand());
 trial=true;assert(!readyGuard());trial=false;
 warmup=true;assert(!readyGuard());warmup=false;
 modeSetup=true;assert(!readyGuard());modeSetup=false;
 progress=1;assert(!readyGuard());progress=0;
 raw=311;sample();assert(!bahaya);
 raw=312;sample();assert(bahaya&&audible.pending==1&&valveManual);
 assert(closeCommand()&&!readyGuard());
 raw=281;sample();now+=2999;sample();assert(bahaya);
 raw=282;sample();raw=281;sample();now+=3000;sample();
 assert(!bahaya&&audible.pending==1);
 assert(closeCommand()&&!readyGuard());
 audible.acknowledge();flame=1500;sample();assert(!bahaya);
 flame=1499;sample();assert(!apiAktif);now+=149;sample();assert(!apiAktif);now++;sample();assert(apiAktif&&audible.pending==2);
 assert(closeCommand()&&!readyGuard());
 audible.acknowledge();assert(closeCommand()&&!readyGuard());
 audible.resume();
 flame=1650;sample();now+=999;sample();assert(apiAktif);
 now++;sample();assert(!apiAktif&&audible.pending==2);
 flame=1499;sample();now+=100;flame=4095;sample();now+=200;sample();assert(!apiAktif);
 audible.acknowledge();raw=161;
 for(int i=0;i<60;i++){now+=500;sample();}
 assert(!bahaya&&closeCommand()&&readyGuard());
 valveManual=false;assert(!closeCommand());
 raw=0;sample();now+=1000;sample();assert(samples.fault&&bahaya&&closeCommand()&&!readyGuard());
 cfg.v[1]=200;assert(cfg.limit(161)==361);
 cfg.v[0]=1;cfg.v[1]=400;assert(cfg.limit(161)==400);
}
'''
with tempfile.TemporaryDirectory() as d:
 f=Path(d)/'test.cpp'; f.write_text(src)
 subprocess.run(['g++','-I',str(root),str(f),'-o',d+'/sensor'],check=True)
 subprocess.run([d+'/sensor'],check=True)
print('ADC, hysteresis, timing, latch, fault, valve command and readyGuard PASS')
