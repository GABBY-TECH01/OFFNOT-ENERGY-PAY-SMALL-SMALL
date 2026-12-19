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

    if (!supabaseUrl || !supabasePublicKey || !supabaseSecretKey) {
      return jsonResponse(
        { error: 'SUPABASE_NOT_CONFIGURED', message: 'Supabase Edge Function environment variables are missing.' },
        503
      );
    }
    if (!paystackSecret) {
      return jsonResponse(
        { error: 'PAYSTACK_NOT_CONFIGURED', message: 'PAYSTACK_SECRET_KEY is not configured in Edge Function secrets.' },
        503
      );
    }

    const authHeader = req.headers.get('Authorization') ?? '';
    if (!authHeader.startsWith('Bearer ')) {
      return jsonResponse({ error: 'UNAUTHORIZED', message: 'Missing authentication token.' }, 401);
    }

    const userClient = createClient(supabaseUrl, supabasePublicKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const {
      data: { user },
      error: userErr,
    } = await userClient.auth.getUser();

    if (userErr || !user) {
      return jsonResponse({ error: 'UNAUTHORIZED', message: 'Invalid or expired session.' }, 401);
    }

    const adminClient = createClient(supabaseUrl, supabaseSecretKey);

    const { data: profile } = await adminClient
      .from('profiles')
      .select('id, email, display_name, disabled')
      .eq('auth_user_id', user.id)
      .single();

    if (!profile) {
      return jsonResponse({ error: 'PROFILE_NOT_FOUND', message: 'Customer profile not found.' }, 404);
    }
    if (profile.disabled) {
      return jsonResponse({ error: 'ACCOUNT_SUSPENDED', message: 'Account is suspended.' }, 403);
    }

    const body = (await req.json().catch(() => ({}))) as {
      orderId?: string;
      requestedAmountNgn?: number;
      instalmentNumber?: number;
      callbackUrl?: string;
    };

    const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
    if (!orderId) {
      return jsonResponse({ error: 'INVALID_ORDER', message: 'Order ID is required.' }, 400);
    }

    const { data: order, error: orderErr } = await adminClient
      .from('orders')
      .select('*')
      .eq('id', orderId)
      .single();

    if (orderErr || !order) {
      return jsonResponse({ error: 'ORDER_NOT_FOUND', message: 'Order does not exist.' }, 404);
    }
    if (order.user_id !== profile.id) {
      return jsonResponse({ error: 'FORBIDDEN', message: 'You can only pay for your own orders.' }, 403);
    }
    if (
      ['CANCELLED', 'REJECTED', 'REFUNDED', 'REFUND_REQUESTED', 'COMPLETED'].includes(order.order_status) ||
      order.approval_status === 'PENDING_APPROVAL' ||
      order.approval_status === 'REJECTED'
    ) {
      return jsonResponse({ error: 'ORDER_NOT_PAYABLE', message: 'Order is not eligible for payment.' }, 409);
    }

    const outstandingNgn = Math.max(0, Number(order.outstanding_balance_ngn) || 0);
    if (outstandingNgn <= 0) {
      return jsonResponse({ error: 'ALREADY_PAID', message: 'Order is already fully paid.' }, 409);
    }

    // Determine authoritative server-validated charge amount
    let chargeNgn = outstandingNgn;
    let instalmentNumber = Math.min(52, Math.max(1, Number(body.instalmentNumber) || 1));

    if (order.payment_plan === 'instalment') {
      const { data: nextInst } = await adminClient
        .from('instalment_payments')
        .select('*')
        .eq('order_id', order.id)
        .neq('status', 'PAID')
        .order('instalment_number', { ascending: true })
        .limit(1)
        .maybeSingle();

      if (nextInst) {
        instalmentNumber = nextInst.instalment_number;
        const scheduledRemaining = Math.max(0, Number(nextInst.amount_due_ngn) - Number(nextInst.amount_paid_ngn || 0));
        if (typeof body.requestedAmountNgn === 'number' && Number.isFinite(body.requestedAmountNgn)) {
          const minPart = Math.min(1000, outstandingNgn);
          const reqRounded = Math.round(body.requestedAmountNgn);
          if (reqRounded < minPart || reqRounded > outstandingNgn) {
            return jsonResponse(
              {
                error: 'INVALID_AMOUNT',
                message: `Payment must be between ₦${minPart.toLocaleString()} and ₦${outstandingNgn.toLocaleString()}.`,
              },
              400
            );
          }
          chargeNgn = reqRounded;
        } else {
          chargeNgn = scheduledRemaining > 0 ? Math.min(outstandingNgn, scheduledRemaining) : outstandingNgn;
        }
      }
    }

    const amountKobo = Math.round(chargeNgn * 100);
    const bytes = new Uint8Array(5);
    crypto.getRandomValues(bytes);
    const randHex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
    const reference = `OFFNOT-PSK-${Date.now()}-${randHex}`;
    const receiptNumber = `RCP-${String(Date.now()).slice(-6)}-${randHex.slice(0, 4)}`;

    const safeCallback =
      typeof body.callbackUrl === 'string' && /^https?:\/\//i.test(body.callbackUrl.trim())
        ? body.callbackUrl.trim()
        : undefined;

    const pskRes = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${paystackSecret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: order.customer_email || profile.email,
        amount: amountKobo,
        currency: 'NGN',
        reference,
        callback_url: safeCallback,
        channels: ['card', 'bank', 'ussd', 'bank_transfer'],
        metadata: {
          orderId: order.id,
          orderNumber: order.order_number,
          profileId: profile.id,
          instalmentNumber,
          expectedAmountKobo: amountKobo,
          merchant: 'OFFNOT ENERGY',
        },
      }),
    });

    const pskPayload = (await pskRes.json()) as {
      status?: boolean;
      message?: string;
      data?: { authorization_url: string; access_code: string; reference: string };
    };

    if (!pskRes.ok || !pskPayload.status || !pskPayload.data) {
      return jsonResponse(
        { error: 'PAYSTACK_INIT_FAILED', message: pskPayload.message || 'Unable to initialize Paystack.' },
        502
      );
    }

    await adminClient.from('payment_transactions').insert({
      receipt_number: receiptNumber,
      reference: pskPayload.data.reference,
      order_id: order.id,
      order_number: order.order_number,
      user_id: profile.id,
      customer_name: order.customer_name,
      customer_email: order.customer_email || profile.email,
      amount_ngn: chargeNgn,
      amount_kobo: amountKobo,
      currency: 'NGN',
      method: 'paystack',
      channel: 'paystack_checkout',
      gateway_status: 'initiated',
      status: 'INITIATED',
      instalment_number: instalmentNumber,
      notes: 'Initialized via Supabase Edge Function',
    });

    return jsonResponse({
      reference: pskPayload.data.reference,
      authorizationUrl: pskPayload.data.authorization_url,
      accessCode: pskPayload.data.access_code,
      amountNgn: chargeNgn,
    });
  } catch (err) {
    console.error('paystack-initialize error:', err);
    return jsonResponse({ error: 'INTERNAL_ERROR', message: 'Failed to initialize Paystack payment.' }, 500);
  }
});
