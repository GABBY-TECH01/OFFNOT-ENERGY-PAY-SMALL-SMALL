import React, { useEffect, useState } from 'react';
import { CheckCircle2, Lock, Plus, RotateCcw, Save, Trash2, Truck } from 'lucide-react';
import {
  BRANCH_PICKUP_ZONE,
  DEFAULT_DELIVERY_ZONES,
  MAX_DELIVERY_ZONES,
  normalizeDeliveryZones,
  type DeliveryZoneConfig,
} from '../shared/deliveryZones';
import { formatNgn } from '../utils/instalments';

interface DeliveryZonesEditorCardProps {
  currentZones: DeliveryZoneConfig[] | undefined;
  isSuperAdmin: boolean;
  getAccessToken: () => Promise<string>;
  onSaved: (zones: DeliveryZoneConfig[], message: string) => void;
  onError: (message: string) => void;
}

export function DeliveryZonesEditorCard({
  currentZones,
  isSuperAdmin,
  getAccessToken,
  onSaved,
  onError,
}: DeliveryZonesEditorCardProps) {
  const [draftZones, setDraftZones] = useState<DeliveryZoneConfig[]>(() =>
    normalizeDeliveryZones(currentZones)
  );
  const [saving, setSaving] = useState(false);
  const [localSuccess, setLocalSuccess] = useState('');
  const [localError, setLocalError] = useState('');
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!dirty) {
      setDraftZones(normalizeDeliveryZones(currentZones));
    }
  }, [currentZones, dirty]);

  const updateZone = (index: number, patch: Partial<DeliveryZoneConfig>) => {
    setDirty(true);
    setLocalSuccess('');
    setLocalError('');
    setDraftZones((prev) => prev.map((z, i) => (i === index ? { ...z, ...patch } : z)));
  };

  const handleAddZone = () => {
    if (draftZones.length >= MAX_DELIVERY_ZONES) return;
    setDirty(true);
    setLocalSuccess('');
    setLocalError('');
    setDraftZones((prev) => [
      ...prev,
      {
        id: `custom_zone_${Date.now().toString(36)}`,
        label: '',
        fee: 0,
        state: 'Nigeria',
      },
    ]);
  };

  const handleRemoveZone = (index: number) => {
    if (draftZones.length <= 1) return;
    setDirty(true);
    setLocalSuccess('');
    setLocalError('');
    setDraftZones((prev) => prev.filter((_, i) => i !== index));
  };

  const handleResetDefaults = () => {
    setDirty(true);
    setLocalSuccess('');
    setLocalError('');
    setDraftZones(DEFAULT_DELIVERY_ZONES.map((z) => ({ ...z })));
  };

  const handleSave = async () => {
    if (!isSuperAdmin || saving) return;
    setLocalSuccess('');
    setLocalError('');

    for (let i = 0; i < draftZones.length; i += 1) {
      const z = draftZones[i];
      if (!z.label.trim() || z.label.trim().length < 2) {
        setLocalError(`Zone #${i + 1} needs a label of at least 2 characters.`);
        return;
      }
      if (!Number.isFinite(Number(z.fee)) || Number(z.fee) < 0) {
        setLocalError(`Fee for "${z.label.trim()}" must be ₦0 or higher.`);
        return;
      }
    }

    setSaving(true);
    try {
      const idToken = await getAccessToken();
      const res = await fetch('/api/admin/delivery-zones', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          deliveryZones: draftZones.map((z) => ({
            id: z.id,
            label: z.label.trim(),
            fee: Math.round(Math.max(0, Number(z.fee) || 0)),
            state: (z.state || 'Nigeria').trim(),
          })),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: string;
        deliveryZones?: DeliveryZoneConfig[];
        changeSummary?: string;
        storedViaHeroConfigFallback?: boolean;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.message || data.error || 'Unable to save delivery zone fees.');
      }
      const savedZones = normalizeDeliveryZones(data.deliveryZones || draftZones);
      setDraftZones(savedZones);
      setDirty(false);
      const msg = data.storedViaHeroConfigFallback
        ? 'Delivery zone fees saved and synced to Checkout (run migration 202612220002 to enable dedicated DB column).'
        : 'Delivery zone fees saved. New checkouts will use these updated rates immediately.';
      setLocalSuccess(msg);
      onSaved(savedZones, msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save delivery zone fees.';
      setLocalError(msg);
      onError(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Truck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
            Delivery Zone Fees
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Configure the delivery zones and fees shown on Checkout and enforced server-side.
            Updated fees apply strictly to <strong>new orders</strong> — historical orders remain unchanged.
          </p>
        </div>
        {isSuperAdmin && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleResetDefaults}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Reset Defaults
            </button>
            <button
              type="button"
              disabled={draftZones.length >= MAX_DELIVERY_ZONES}
              onClick={handleAddZone}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-700/40 dark:border-emerald-700 text-xs font-bold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 disabled:opacity-50 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Add Zone
            </button>
          </div>
        )}
      </div>

      {/* Locked Branch Pickup row */}
      <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 font-bold text-emerald-900 dark:text-emerald-200">
          <Lock className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
          <span>{BRANCH_PICKUP_ZONE.label}</span>
          <span className="font-normal text-emerald-800/80 dark:text-emerald-300/80">
            ({BRANCH_PICKUP_ZONE.state})
          </span>
        </div>
        <span className="font-mono-num font-extrabold text-emerald-800 dark:text-emerald-300">
          {formatNgn(0)} · Locked Free
        </span>
      </div>

      {!isSuperAdmin ? (
        <div className="space-y-2 text-xs">
          {draftZones.map((zone) => (
            <div
              key={zone.id}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-4 py-3 flex items-center justify-between gap-3"
            >
              <div>
                <p className="font-bold text-slate-900 dark:text-white">{zone.label}</p>
                <p className="text-slate-600 dark:text-slate-400">{zone.state}</p>
              </div>
              <span className="font-mono-num font-bold text-slate-900 dark:text-white">
                {formatNgn(zone.fee)}
              </span>
            </div>
          ))}
          <p className="text-slate-600 dark:text-slate-400 pt-1">
            Only the Super Admin can modify checkout delivery zone fees.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {draftZones.map((zone, idx) => (
            <div
              key={`${zone.id}-${idx}`}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
            >
              <div className="md:col-span-5">
                <label
                  htmlFor={`delivery-zone-label-${idx}`}
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Zone Label
                </label>
                <input
                  id={`delivery-zone-label-${idx}`}
                  type="text"
                  maxLength={100}
                  value={zone.label}
                  onChange={(e) => updateZone(idx, { label: e.target.value })}
                  placeholder="e.g. Ibadan Metropolis Delivery"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                />
              </div>

              <div className="md:col-span-3">
                <label
                  htmlFor={`delivery-zone-state-${idx}`}
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Coverage Region / State
                </label>
                <input
                  id={`delivery-zone-state-${idx}`}
                  type="text"
                  maxLength={60}
                  value={zone.state}
                  onChange={(e) => updateZone(idx, { state: e.target.value })}
                  placeholder="e.g. Oyo State"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                />
              </div>

              <div className="md:col-span-3">
                <label
                  htmlFor={`delivery-zone-fee-${idx}`}
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Delivery Fee (₦)
                </label>
                <input
                  id={`delivery-zone-fee-${idx}`}
                  type="number"
                  min={0}
                  step={500}
                  value={zone.fee}
                  onChange={(e) => {
                    const nextVal = e.target.value === '' ? 0 : Math.max(0, Number(e.target.value));
                    updateZone(idx, { fee: Number.isFinite(nextVal) ? Math.round(nextVal) : 0 });
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-num text-slate-900 dark:text-white"
                />
              </div>

              <div className="md:col-span-1 flex md:justify-end">
                <button
                  type="button"
                  disabled={draftZones.length <= 1}
                  aria-label={`Remove ${zone.label || `zone ${idx + 1}`}`}
                  onClick={() => handleRemoveZone(idx)}
                  className="p-2 rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-40 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}

          {localError && (
            <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-4 py-2.5 text-xs font-semibold text-red-700 dark:text-red-300">
              {localError}
            </div>
          )}

          {localSuccess && (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-2.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{localSuccess}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <span className="text-xs text-slate-600 dark:text-slate-400">
              {dirty ? 'You have unsaved delivery fee changes.' : 'Checkout is synced with these live fees.'}
            </span>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-extrabold cursor-pointer transition-colors"
            >
              <Save className="w-4 h-4" aria-hidden="true" />
              {saving ? 'Saving Delivery Fees...' : 'Save Delivery Fees'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
