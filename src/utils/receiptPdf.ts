import { jsPDF } from 'jspdf';
import type { Order, PaymentRecord, StoreSetting } from '../types';
import { formatOrderPlanLabel, formatOrderStatusLabel } from './instalments';
import {
  maskVerifierIdentity,
  OFFICIAL_COMPANY_EMAIL,
  OFFICIAL_COMPANY_NAME,
  OFFICIAL_CUSTOMER_SERVICE_PHONE,
  resolveBranchByNameOrId,
} from './branches';

function formatMoneyPdf(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `NGN ${safe.toLocaleString('en-NG')}`;
}

function toIsoDateDisplay(val: unknown): string {
  if (!val) return 'Recorded';
  if (typeof val === 'string' || typeof val === 'number') {
    const d = new Date(val);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString('en-NG', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
    }
  }
  return 'Recorded';
}

async function fetchImageDataUrl(src?: string): Promise<string | null> {
  if (!src || typeof window === 'undefined') return null;
  if (src.startsWith('data:image/')) return src;
  try {
    const res = await fetch(src, { mode: 'cors' });
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () =>
        resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export interface ReceiptPdfInput {
  payment?: PaymentRecord | null;
  order: Order;
  orderPayments?: PaymentRecord[];
  storeSettings?: StoreSetting | null;
  logoUrl?: string;
}

export function resolveOrderItemsSummary(order: Order): string {
  if (order.packageName) {
    return `${order.packageName} (Qty: 1 Package)`;
  }
  if (order.items && order.items.length > 0) {
    return order.items
      .map((item) => `${item.name} × ${item.quantity}`)
      .join(', ');
  }
  return order.orderNumber;
}

export function resolveFulfilmentDisplay(
  order: Order,
  storeSettings?: StoreSetting | null
): {
  modeLabel: string;
  locationTitle: string;
  locationAddress: string;
  locationPhone?: string;
} {
  const branch = resolveBranchByNameOrId(
    order.collectionBranchId || order.collectionBranchName || order.deliveryBranch,
    storeSettings?.branches
  );

  if (order.fulfilmentType === 'BRANCH_PICKUP' || (!order.deliveryAddress && branch)) {
    return {
      modeLabel: 'Branch Pickup Collection',
      locationTitle: order.collectionBranchName || branch?.name || 'OFFNOT ENERGY — DUGBE BRANCH',
      locationAddress:
        order.collectionBranchAddress ||
        branch?.address ||
        'Opposite Sweetco, Dugbe, Iyaganku Road, Ibadan',
      locationPhone: order.collectionBranchPhone || branch?.phone || '07064159047',
    };
  }

  return {
    modeLabel: order.requiresInstallation
      ? 'Home / Business Delivery & Installation'
      : 'Home / Business Delivery',
    locationTitle: order.deliveryState ? `Delivery (${order.deliveryState})` : 'Customer Delivery Address',
    locationAddress: order.deliveryAddress || branch?.address || 'Customer address on file',
    locationPhone: order.customerPhone || branch?.phone,
  };
}

export function buildReceiptDetailsModel(input: ReceiptPdfInput) {
  const { payment, order, storeSettings } = input;
  const fulfilment = resolveFulfilmentDisplay(order, storeSettings);
  const receiptNumber =
    payment?.receiptNumber ||
    order.primaryReceiptNumber ||
    `RCP-${order.orderNumber}`;
  const isVerified = payment
    ? payment.status === 'VERIFIED'
    : order.paymentVerificationStatus === 'VERIFIED' ||
      order.paymentStatus === 'FULLY_PAID';

  const originalPrice =
    typeof order.originalProductPriceNgn === 'number' && order.originalProductPriceNgn > 0
      ? order.originalProductPriceNgn
      : order.subtotalNgn;

  const serviceCharge =
    typeof order.serviceChargeNgn === 'number'
      ? order.serviceChargeNgn
      : order.instalmentSurchargeNgn ?? 0;

  const deliveryFee = (order.deliveryFeeNgn ?? 0) + (order.installationFeeNgn ?? 0);

  const verificationLabel =
    order.paymentVerificationStatus ||
    (payment?.status === 'VERIFIED'
      ? 'VERIFIED'
      : payment?.status === 'FAILED'
        ? 'FAILED'
        : order.paymentStatus === 'FULLY_PAID'
          ? 'VERIFIED'
          : 'PENDING');

  const deliveryInstallStatus = order.requiresInstallation
    ? order.installationScheduledDate
      ? `Installation Scheduled (${order.installationScheduledDate})`
      : order.deliveryAuthorized
        ? 'Eligible to Schedule Installation'
        : 'Locked Pending 100% Verified Payment'
    : order.deliveryScheduledDate
      ? `${order.fulfilmentType === 'BRANCH_PICKUP' ? 'Pickup' : 'Delivery'} Scheduled (${order.deliveryScheduledDate})`
      : order.deliveryAuthorized
        ? `Ready for ${order.fulfilmentType === 'BRANCH_PICKUP' ? 'Branch Pickup' : 'Delivery'}`
        : 'Locked Pending Full Payment Verification';

  return {
    companyName: OFFICIAL_COMPANY_NAME,
    companyEmail: storeSettings?.supportEmail || OFFICIAL_COMPANY_EMAIL,
    customerServicePhone: storeSettings?.supportPhone || OFFICIAL_CUSTOMER_SERVICE_PHONE,
    receiptNumber,
    orderReference: order.orderNumber,
    gatewayReference: payment?.reference || order.orderNumber,
    customerName: payment?.customerName || order.customerName,
    customerEmail: payment?.customerEmail || order.customerEmail,
    customerPhone: order.customerPhone || 'Not Provided',
    itemsSummary: resolveOrderItemsSummary(order),
    originalPriceNgn: originalPrice,
    serviceChargeNgn: serviceCharge,
    deliveryChargeNgn: deliveryFee,
    totalOrderAmountNgn: order.totalAmountNgn,
    amountPaidNgn: payment ? payment.amountNgn : order.amountPaidNgn,
    cumulativePaidNgn: order.amountPaidNgn,
    outstandingBalanceNgn: order.outstandingBalanceNgn,
    paymentMethod: payment?.method
      ? `${payment.method.replace(/_/g, ' ').toUpperCase()}${payment.channel ? ` (${payment.channel})` : ''}`
      : 'PENDING PAYMENT',
    instalmentDuration: formatOrderPlanLabel(order),
    fulfilment,
    orderDate: toIsoDateDisplay(payment?.createdAt || order.createdAt),
    paymentStatus: order.paymentStatus,
    verificationStatus: verificationLabel,
    verifiedByLabel: maskVerifierIdentity(payment?.verifiedBy, isVerified),
    deliveryInstallStatus: `${formatOrderStatusLabel(order.orderStatus)} — ${deliveryInstallStatus}`,
    isVerified,
  };
}

export async function generateOrderReceiptPdf(input: ReceiptPdfInput): Promise<void> {
  const details = buildReceiptDetailsModel(input);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;
  let y = 14;

  // Brand top header bar
  doc.setFillColor(4, 120, 87);
  doc.rect(0, 0, pageWidth, 6, 'F');
  y = 14;

  const logoSrc = input.logoUrl || input.storeSettings?.logoUrl || '/assets/offnot-logo.jpg';
  const logoData = await fetchImageDataUrl(logoSrc);
  if (logoData) {
    try {
      doc.addImage(logoData, 'JPEG', margin, y, 22, 14);
    } catch {
      // Ignore image decoding failure gracefully
    }
  }

  const textStartX = logoData ? margin + 26 : margin;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(details.companyName, textStartX, y + 5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text('CLEAN ENERGY, STRONGER TOMORROW', textStartX, y + 9.5);
  doc.text(
    `Official Email: ${details.companyEmail}  |  Customer Service: ${details.customerServicePhone}`,
    textStartX,
    y + 13.5
  );

  // Right receipt badge
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('OFFICIAL RECEIPT', pageWidth - margin, y + 3, { align: 'right' });
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(details.receiptNumber, pageWidth - margin, y + 8.5, { align: 'right' });
  doc.setFontSize(8.5);
  doc.setTextColor(details.isVerified ? 4 : 180, details.isVerified ? 120 : 83, details.isVerified ? 87 : 9);
  doc.text(`VERIFICATION: ${details.verificationStatus}`, pageWidth - margin, y + 13.5, {
    align: 'right',
  });

  y += 20;
  doc.setDrawColor(226, 232, 240);
  doc.line(margin, y, pageWidth - margin, y);
  y += 7;

  // Customer & Order Metadata Box
  const drawFieldRow = (labelLeft: string, valLeft: string, labelRight: string, valRight: string) => {
    const colMid = pageWidth / 2 + 2;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(labelLeft.toUpperCase(), margin, y);
    doc.text(labelRight.toUpperCase(), colMid, y);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    const leftLines = doc.splitTextToSize(valLeft || '-', pageWidth / 2 - margin - 4);
    const rightLines = doc.splitTextToSize(valRight || '-', pageWidth - margin - colMid);
    doc.text(leftLines, margin, y + 4.2);
    doc.text(rightLines, colMid, y + 4.2);
    y += Math.max(leftLines.length, rightLines.length) * 4.5 + 6;
  };

  drawFieldRow('Customer Full Name', details.customerName, 'Order Reference', details.orderReference);
  drawFieldRow('Customer Email', details.customerEmail, 'Order Date', details.orderDate);
  drawFieldRow('Customer Phone', details.customerPhone, 'Payment Method', details.paymentMethod);
  drawFieldRow('Payment Plan / Duration', details.instalmentDuration, 'Payment Status', details.paymentStatus);
  drawFieldRow(
    'Payment Verified By',
    details.verifiedByLabel,
    'Transaction / Bank Ref',
    details.gatewayReference
  );

  // Collection Branch or Delivery Address Box
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  const addrLines = doc.splitTextToSize(
    `${details.fulfilment.locationTitle}\n${details.fulfilment.locationAddress}${
      details.fulfilment.locationPhone ? ` | Tel: ${details.fulfilment.locationPhone}` : ''
    }`,
    pageWidth - margin * 2 - 8
  );
  const branchBoxH = addrLines.length * 4.5 + 11;
  doc.roundedRect(margin, y, pageWidth - margin * 2, branchBoxH, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(4, 120, 87);
  doc.text(`FULFILMENT MODE: ${details.fulfilment.modeLabel.toUpperCase()}`, margin + 4, y + 5.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(addrLines, margin + 4, y + 10);
  y += branchBoxH + 6;

  // Items Purchased Section
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text('PRODUCT(S) / SOLAR PACKAGE PURCHASED', margin, y);
  y += 4;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  if (input.order.packageName) {
    doc.text(`${input.order.packageName} (Qty: 1 Package)`, margin, y + 2);
    y += 7;
  } else if (input.order.items && input.order.items.length > 0) {
    for (const item of input.order.items) {
      doc.text(
        `• ${item.name} (${item.model}) × ${item.quantity} — ${formatMoneyPdf(item.lineTotalNgn)}`,
        margin,
        y + 2
      );
      y += 5;
    }
    y += 2;
  } else {
    doc.text(details.itemsSummary, margin, y + 2);
    y += 7;
  }

  // Monetary Breakdown Table
  doc.setFillColor(241, 245, 249);
  doc.rect(margin, y, pageWidth - margin * 2, 7, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text('DESCRIPTION', margin + 3, y + 4.8);
  doc.text('AMOUNT', pageWidth - margin - 3, y + 4.8, { align: 'right' });
  y += 9;

  const drawMoneyRow = (label: string, amount: string, bold = false, accentColor?: [number, number, number]) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(9.5);
    if (accentColor) {
      doc.setTextColor(accentColor[0], accentColor[1], accentColor[2]);
    } else {
      doc.setTextColor(15, 23, 42);
    }
    doc.text(label, margin + 3, y);
    doc.text(amount, pageWidth - margin - 3, y, { align: 'right' });
    y += 5.5;
  };

  drawMoneyRow('Original Product / Package Price', formatMoneyPdf(details.originalPriceNgn));
  drawMoneyRow(
    `Instalment Service Charge (${input.order.approvedServiceChargePercent ?? 0}%)`,
    formatMoneyPdf(details.serviceChargeNgn)
  );
  drawMoneyRow('Delivery / Installation Charge', formatMoneyPdf(details.deliveryChargeNgn));
  doc.setDrawColor(203, 213, 225);
  doc.line(margin, y - 2, pageWidth - margin, y - 2);
  drawMoneyRow('Total Order Amount', formatMoneyPdf(details.totalOrderAmountNgn), true);
  drawMoneyRow(
    input.payment ? 'Amount Paid (This Receipt)' : 'Amount Paid to Date',
    formatMoneyPdf(details.amountPaidNgn),
    true,
    [4, 120, 87]
  );
  if (input.payment) {
    drawMoneyRow('Cumulative Verified Paid', formatMoneyPdf(details.cumulativePaidNgn), false, [4, 120, 87]);
  }
  drawMoneyRow(
    'Outstanding Balance',
    formatMoneyPdf(details.outstandingBalanceNgn),
    true,
    details.outstandingBalanceNgn > 0 ? [194, 65, 12] : [4, 120, 87]
  );

  y += 3;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text('DELIVERY / INSTALLATION STATUS', margin, y);
  y += 4.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  const statusLines = doc.splitTextToSize(details.deliveryInstallStatus, pageWidth - margin * 2);
  doc.text(statusLines, margin, y);
  y += statusLines.length * 4.5 + 4;

  // Footer note
  doc.setDrawColor(226, 232, 240);
  doc.line(margin, y, pageWidth - margin, y);
  y += 5;
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  const footerText =
    `Official Receipt issued by OFFNOT ENERGY (${details.companyEmail} | Customer Service: ${details.customerServicePhone}). ` +
    `Delivery or installation occurs strictly after 100% verified full payment. Keep this receipt for warranty & collection.`;
  doc.text(doc.splitTextToSize(footerText, pageWidth - margin * 2), margin, y);

  doc.save(`${details.receiptNumber}.pdf`);
}
