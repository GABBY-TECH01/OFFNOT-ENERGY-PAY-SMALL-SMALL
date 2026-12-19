import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'METHOD_NOT_ALLOWED', message: 'Use POST.' }, 405);
  }

  try {
    const cleanEnv = (name: string) =>
      (Deno.env.get(name) ?? '').trim().replace(/^["']+|["']+$/g, '').replace(/[\r\n]+/g, '').trim();
    const supabaseUrl = cleanEnv('SUPABASE_URL').replace(/\/+$/, '');
    const supabasePublicKey =
      cleanEnv('SUPABASE_PUBLISHABLE_KEY') || cleanEnv('SUPABASE_ANON_KEY');
    const supabaseSecretKey =
      cleanEnv('SUPABASE_SECRET_KEY') || cleanEnv('SUPABASE_SERVICE_ROLE_KEY');
    const paystackSecret = cleanEnv('PAYSTACK_SECRET_KEY');

    if (!supabaseUrl || !supabasePublicKey || !supabaseSecretKey || !paystackSecret) {
      return jsonResponse({ error: 'NOT_CONFIGURED', message: 'Supabase or Paystack secrets missing.' }, 503);
    }

    const authHeader = req.headers.get('Authorization') ?? '';
    if (!authHeader.startsWith('Bearer ')) {
      return jsonResponse({ error: 'UNAUTHORIZED', message: 'Missing token.' }, 401);
    }

    const userClient = createClient(supabaseUrl, supabasePublicKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const {
      data: { user },
      error: authErr,
    } = await userClient.auth.getUser();

    if (authErr || !user) {
      return jsonResponse({ error: 'UNAUTHORIZED', message: 'Invalid session.' }, 401);
    }

    const body = (await req.json().catch(() => ({}))) as { reference?: string };
    const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
    if (!/^[a-zA-Z0-9_-]{6,120}$/.test(reference)) {
      return jsonResponse({ error: 'INVALID_REFERENCE', message: 'Invalid Paystack reference.' }, 400);
    }

    const adminClient = createClient(supabaseUrl, supabaseSecretKey);

    // Check caller profile or active staff privilege
    const { data: callerProfile } = await adminClient
      .from('profiles')
      .select('id, disabled')
      .eq('auth_user_id', user.id)
      .single();

    if (!callerProfile || callerProfile.disabled) {
      return jsonResponse({ error: 'FORBIDDEN', message: 'Profile not active.' }, 403);
    }

    const { data: adminRecord } = await adminClient
      .from('admin_users')
      .select('role, active')
      .eq('profile_id', callerProfile.id)
      .maybeSingle();

    const isStaff = Boolean(adminRecord?.active);

    // Verify directly against Paystack API
    const pskRes = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${paystackSecret}` },
    });

    const payload = (await pskRes.json()) as {
      status?: boolean;
      message?: string;
      data?: {
        id?: number;
        status: string;
        amount: number;
        currency: string;
        reference: string;
        channel?: string;
        metadata?: {
          orderId?: string;
          instalmentNumber?: number;
          expectedAmountKobo?: number;
        };
      };
    };

    if (!pskRes.ok || !payload.status || !payload.data) {
      return jsonResponse(
        { error: 'PAYSTACK_VERIFY_FAILED', message: payload.message || 'Verification failed.' },
        502
      );
    }

    const txData = payload.data;
    if (txData.status !== 'success' || txData.currency !== 'NGN' || txData.amount <= 0) {
      return jsonResponse(
        {
          error: 'PAYMENT_NOT_CONFIRMED',
          message: `Gateway returned status "${txData.status}" (${txData.currency}).`,
        },
        402
      );
    }

    // Look up existing initiated transaction or metadata orderId
    const { data: existingTx } = await adminClient
      .from('payment_transactions')
      .select('order_id, user_id, amount_kobo, instalment_number')
      .eq('reference', reference)
      .maybeSingle();

    const resolvedOrderId = existingTx?.order_id || txData.metadata?.orderId || '';
    if (!resolvedOrderId) {
      return jsonResponse({ error: 'ORDER_NOT_LINKED', message: 'Transaction is missing order metadata.' }, 400);
    }

    const expectedKobo = existingTx?.amount_kobo ?? txData.metadata?.expectedAmountKobo ?? 0;
    if (expectedKobo > 0 && txData.amount < expectedKobo) {
      return jsonResponse(
        { error: 'AMOUNT_MISMATCH', message: 'Paid amount is less than initialized transaction amount.' },
        402
      );
    }

    const { data: order } = await adminClient
      .from('orders')
      .select('user_id')
      .eq('id', resolvedOrderId)
      .single();

    if (!order || (!isStaff && order.user_id !== callerProfile.id)) {
      return jsonResponse({ error: 'FORBIDDEN', message: 'You are not authorized to verify this order.' }, 403);
    }

    const { data: rpcResult, error: rpcErr } = await adminClient.rpc('process_verified_paystack_payment', {
      p_reference: txData.reference,
      p_paystack_tx_id: txData.id ? String(txData.id) : null,
      p_order_id: resolvedOrderId,
      p_amount_kobo: Math.round(txData.amount),
      p_channel: txData.channel || 'paystack',
      p_gateway_payload: txData,
      p_instalment_number: existingTx?.instalment_number ?? txData.metadata?.instalmentNumber ?? 1,
    });

    if (rpcErr) {
      console.error('process_verified_paystack_payment RPC error:', rpcErr);
      return jsonResponse({ error: 'LEDGER_UPDATE_FAILED', message: rpcErr.message }, 500);
    }

    return jsonResponse({
      verified: true,
      reference: txData.reference,
      amountNgn: txData.amount / 100,
      channel: txData.channel || 'paystack',
      result: rpcResult,
    });
  } catch (err) {
    console.error('paystack-verify error:', err);
    return jsonResponse({ error: 'INTERNAL_ERROR', message: 'Failed to verify Paystack transaction.' }, 500);
  }
});
