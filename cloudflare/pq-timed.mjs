// Experimental, fixed-policy Worker exercise. No application jobs are accepted.
import {ml_kem1024_p384 as hybrid} from '@noble/post-quantum/hybrid.js';
import {ml_dsa87 as ml} from '@noble/post-quantum/ml-dsa.js';
import {slh_dsa_sha2_256s as slh} from '@noble/post-quantum/slh-dsa.js';
import {generateProducerKeys, producerId, timedProtocol, TIMED_SUITE} from './pq-booklets.mjs';

const utf = new TextEncoder();
const context = utf.encode('QRS-Worker-offer-v2');
const hex = bytes => Array.from(bytes, b=>b.toString(16).padStart(2,'0')).join('');
export const WINDOW = 60000;

export function checkWindow(start, tick, now = Date.now(), elapsed = performance.now()) {
  const wall = now - start, delta = elapsed - tick;
  if (![wall,delta].every(n=>Number.isFinite(n) && n >= 0 && n < WINDOW))
    throw Error('expired');
}

export function verifyOffer(message, signatures, trusted) {
  if (!ml.verify(signatures.ml, message, trusted.mlDsa, {context}) ||
      !slh.verify(signatures.slh, message, trusted.slhDsa, {context})) throw Error('offer_signature');
}

export async function exercise(ledger) {
  const recipient = hybrid.keygen();
  const receiver = generateProducerKeys();
  const sender = generateProducerKeys();
  try {
    const senderId = await producerId(sender.publicKeys);
    const receiverId = await producerId(receiver.publicKeys);
    const challenge = hex(crypto.getRandomValues(new Uint8Array(32)));
    const start = Date.now(), tick = performance.now();
    const check = () => checkWindow(start,tick);
    const offer = utf.encode(JSON.stringify([TIMED_SUITE,challenge,receiverId,senderId,
      start,start+WINDOW,hex(recipient.publicKey),'cyan','telemetry.record','self-test']));
    const signatures = {
      ml: ml.sign(offer, receiver.secretKeys.mlDsa, {context}),
      slh: slh.sign(offer, receiver.secretKeys.slhDsa, {context}),
    };
    verifyOffer(offer, signatures, receiver.publicKeys);
    const id = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', offer)));
    const protocol = timedProtocol(id);
    const policy = {
      palette:'cyan', version:'self-test-2', maxTtlSeconds:WINDOW/1000,
      operations:['telemetry.record'], scopes:['self-test'],
      recipientId:await protocol.recipientId(recipient.publicKey), producerId:senderId,
    };
    check();
    const marker = crypto.randomUUID();
    const job = {palette:'cyan', operation:'telemetry.record', scope:'self-test', payload:{marker}};
    const encoded = await protocol.sealBooklet({job, recipientPublicKey:recipient.publicKey,
      producerKeys:sender, policy, now:Math.floor(start/1000)});
    check();
    const opened = await protocol.openBooklet({encoded, recipientKeys:recipient,
      trustedProducer:sender.publicKeys, policy});
    recipient.secretKey.fill(0);
    check();
    const deadline = Math.min(start+WINDOW, opened.receipt.expiresAt*1000);
    if (!await ledger.claim(id,start,deadline)) throw Error('claim_failed');
    check();
    if (Date.now() >= deadline || opened.job.payload.marker !== marker ||
        opened.receipt.suite !== TIMED_SUITE) throw Error('round_trip');
    if (await ledger.claim(id,start,deadline)) throw Error('repeat_accepted');
    check();
    return {ok:true,suite:TIMED_SUITE,records:opened.receipt.recordCount,replayRejected:true};
  } finally {
    recipient.secretKey.fill(0);
    for (const pair of [receiver,sender]) {
      pair.secretKeys.mlDsa.fill(0);
      pair.secretKeys.slhDsa.fill(0);
    }
  }
}
