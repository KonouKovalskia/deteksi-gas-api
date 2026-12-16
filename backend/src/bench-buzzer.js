import { check } from './guard.js';

export function benchBuzzer(now) {
  let frame = null;
  let receivedAt = 0;
  let deadline = 0;
  let link = null;

  function status() {
    const online = !!frame && now() - receivedAt < 6000;
    return {
      supported: !!frame,
      online,
      alarm: !!frame?.alarmGas,
      ready: online && frame.benchBuzzerReady === true,
      muted: online && frame.benchBuzzerMuted === true,
      pending: online && deadline > now(),
    };
  }

  return {
    status,
    request() {
      const current = status();
      check(current.ready && !current.muted, 409, 'Tunggu kondisi gas stabil dan ESP32 terhubung.');
      if (!current.pending) deadline = now() + 8000;
      return status();
    },
    observe(next, linkId) {
      if (link !== linkId || now() - receivedAt >= 6000) deadline = 0;
      link = linkId;
      receivedAt = now();
      frame = next.detectorV1 === true && next.gasOnlyBench === true ? next : null;
      if (!frame?.benchBuzzerReady || frame.benchBuzzerMuted) deadline = 0;
      return deadline > now() ? 'SILENCE_BUZZER' : '0';
    },
  };
}
