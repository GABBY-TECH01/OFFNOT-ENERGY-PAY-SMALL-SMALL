import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';
import { jsonResponse } from '../_shared/cors.ts';

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function computeHmacSha512Hex(secret: string, bodyText: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-512' },
    false,
    ['sign']
  );
  const sigBuffer = await crypto.subtle.sign('HMAC', key, enc.encode(bodyText));
  return Array.from(new Uint8Array(sigBuffer), (b) => b.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405);
  }

  try {
    const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').trim();
    const supabaseSecretKey = (
      Deno.env.get('SUPABASE_SECRET_KEY') ??
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ??
      ''
    ).trim();
    const paystackSecret = (Deno.env.get('PAYSTACK_SECRET_KEY') ?? '').trim();

    if (!supabaseUrl || !supabaseSecretKey || !paystackSecret) {
      return jsonResponse({ error: 'NOT_CONFIGURED' }, 503);
    }

    const signature = (req.headers.get('x-paystack-signature') ?? '').trim().toLowerCase();
    if (!signature) {
      return jsonResponse({ error: 'MISSING_SIGNATURE' }, 401);
    }

    const rawBody = await req.text();
    const expectedSig = await computeHmacSha512Hex(paystackSecret, rawBody);
    if (!constantTimeEqualHex(signature, expectedSig)) {
      return jsonResponse({ error: 'INVALID_SIGNATURE' }, 401);
    }

    const eventPayload = JSON.parse(rawBody) as {
      event?: string;
      data?: {
        id?: number;
        status?: string;
        reference?: string;
        amount?: number;
        currency?: string;
        channel?: string;
        metadata?: {
          orderId?: string;
          instalmentNumber?: number;
        };
      };
    };

    const eventType = eventPayload.event || '';
    const txData = eventPayload.data;
    const reference = txData?.reference || '';

    if (!eventType || !reference) {
      return jsonResponse({ received: true, ignored: true });
    }

    const adminClient = createClient(supabaseUrl, supabaseSecretKey);
    const eventKey = `${eventType}:${reference}`;

    // Idempotency guard: ignore duplicate deliveries of the exact same webhook event
    const { error: eventInsertErr } = await adminClient.from('paystack_webhook_events').insert({
      event_key: eventKey,
      event_type: eventType,
      reference,
      payload: eventPayload,
    });

    if (eventInsertErr) {
      if (eventInsertErr.code === '23505') {
        return jsonResponse({ received: true, idempotent: true });
      }
      console.error('Webhook log insert error:', eventInsertErr);
      return jsonResponse({ error: 'WEBHOOK_LOG_ERROR' }, 500);
    }

    if (eventType === 'charge.success' && txData?.status === 'success' && txData.currency === 'NGN') {
      const amountKobo = Math.round(Number(txData.amount) || 0);
      if (amountKobo <= 0) {
        return jsonResponse({ received: true, ignored: 'invalid_amount' });
      }

      const { data: existingTx } = await adminClient
        .from('payment_transactions')
        .select('order_id, instalment_number')
        .eq('reference', reference)
        .maybeSingle();

      const orderId = existingTx?.order_id || txData.metadata?.orderId || '';
      if (!orderId) {
        return jsonResponse({ received: true, ignored: 'missing_order_id' });
      }

      const { error: rpcErr } = await adminClient.rpc('process_verified_paystack_payment', {
        p_reference: reference,
        p_paystack_tx_id: txData.id ? String(txData.id) : null,
        p_order_id: orderId,
        p_amount_kobo: amountKobo,
        p_channel: txData.channel || 'paystack',
        p_gateway_payload: txData,
        p_instalment_number: existingTx?.instalment_number ?? txData.metadata?.instalmentNumber ?? 1,
      });

      if (rpcErr) {
        console.error('Webhook RPC processing error:', rpcErr);
        return jsonResponse({ error: 'PROCESSING_FAILED' }, 500);
      }
    }

    return jsonResponse({ received: true });
  } catch (err) {
    console.error('paystack-webhook error:', err);
    return jsonResponse({ error: 'INTERNAL_ERROR' }, 500);
  }
});
