#pragma once
#include <Preferences.h>
#include <atomic>
#include "esp_ota_ops.h"
#include "mbedtls/ecdsa.h"
#include "mbedtls/sha256.h"
#include "release.h"
struct Settings {
 int v[15]={0,150,30,3000,1500,150,1000,2200,80,80,3200,650,350,1000,1500};
 int limit(int b)const{return v[1]+(v[0]?0:b);}
 bool valid(int b)const{
  const int low[]={0,1,1,3000,100,1,1000,500,50,30,500,50,30,750,500};
  const int high[]={1,4094,500,60000,4000,500,60000,4000,2000,1000,4000,2000,1000,2500,5000};
  for(int i=0;i<15;i++)if(v[i]<low[i]||v[i]>high[i])return false;
  return b>=30&&limit(b)<=4094&&limit(b)>b+v[2]&&v[4]+v[5]<=4094;
 }
};
Settings cfg;
struct SensorWindow{
 int data[60]={},pos=0,count=0,filtered=0,mean=0,span=4095;
 uint32_t last=0,rail=0;
 bool fault=false;
 void add(int raw){
  uint32_t now=millis();
  if(raw<=2||raw>=4093){if(!rail)rail=now;}else rail=0;
  fault=rail&&now-rail>=1000;
  filtered=filtered?(filtered*7+raw+4)/8:raw;
  if(now-last<500)return;
  last=now;data[pos]=raw;pos=(pos+1)%60;if(count<60)count++;
  int lo=4095,hi=0,sum=0;
  for(int i=0;i<count;i++){lo=min(lo,data[i]);hi=max(hi,data[i]);sum+=data[i];}
  span=hi-lo;mean=sum/count;
 }
 // Ambang kestabilan disesuaikan dengan noise MQ-2 pada perangkat aktual
 // (pengamatan udara bersih: span ~100 ADC, deviasi ~50 ADC) tetapi tetap
 // mensyaratkan jendela 30 detik lengkap, bebas fault, dan nilai dekat rerata.
 bool stable(int raw)const{return count==60&&!fault&&mean>=30&&span<=140&&abs(raw-mean)<=70;}
} samples;
std::atomic<int> progress{0};
std::atomic<bool> abortUpdate{false};
bool otaReady=false,trial=false;
uint32_t otaBuild=0,otaAck=0;
bool verifyHeader(const uint8_t *h,uint32_t build){
 uint32_t n=0;for(int i=4;i<8;i++)n=n*256+h[i];
 if(memcmp(h,"LPG1",4)||n!=build||n<=GUARD_BUILD)return false;
 uint8_t hash[32];if(mbedtls_sha256(h,40,hash,0))return false;
 mbedtls_ecp_group g;mbedtls_ecp_group_init(&g);
 mbedtls_ecp_point q;mbedtls_ecp_point_init(&q);
 mbedtls_mpi r,s;mbedtls_mpi_init(&r);mbedtls_mpi_init(&s);
 bool ok=!mbedtls_ecp_group_load(&g,MBEDTLS_ECP_DP_SECP256R1)&&
   !mbedtls_ecp_point_read_binary(&g,&q,GUARD_KEY,sizeof GUARD_KEY)&&
   !mbedtls_ecp_check_pubkey(&g,&q)&&!mbedtls_mpi_read_binary(&r,h+40,32)&&
   !mbedtls_mpi_read_binary(&s,h+72,32)&&!mbedtls_ecdsa_verify(&g,hash,32,&q,&r,&s);
 mbedtls_mpi_free(&r);mbedtls_mpi_free(&s);mbedtls_ecp_point_free(&q);mbedtls_ecp_group_free(&g);
 return ok;
}
bool installImage(HTTPClient& request,uint32_t build){
 const esp_partition_t* slot=esp_ota_get_next_update_partition(nullptr);
 int len=request.getSize()-104;
 if(!slot||len<1024||len>int(slot->size))return false;
 auto stream=request.getStreamPtr();uint8_t h[104],buf[2048],digest[32];
 if(stream->readBytes(h,sizeof h)!=sizeof h||!verifyHeader(h,build)||abortUpdate)return false;
 esp_ota_handle_t handle;
 if(esp_ota_begin(slot,len,&handle)!=ESP_OK)return false;
 mbedtls_sha256_context sha;mbedtls_sha256_init(&sha);
 bool good=!mbedtls_sha256_starts(&sha,0);
 for(int off=0;good&&off<len;){
   size_t n=min(2048,len-off);
   good=!abortUpdate&&stream->readBytes(buf,n)==n&&!mbedtls_sha256_update(&sha,buf,n)
        &&esp_ota_write(handle,buf,n)==ESP_OK;
   off+=n;progress=2+off*96/len;delay(1);
 }
 good=good&&!mbedtls_sha256_finish(&sha,digest)&&!memcmp(h+8,digest,32);
 mbedtls_sha256_free(&sha);
 if(!good||abortUpdate){esp_ota_abort(handle);return false;}
 return esp_ota_end(handle)==ESP_OK&&!abortUpdate&&esp_ota_set_boot_partition(slot)==ESP_OK;
}
