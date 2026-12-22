/// <reference types="google.maps" />
import React, { useEffect, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map,
  Pin,
  useAdvancedMarkerRef,
  useApiIsLoaded,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { ExternalLink, MapPin, Phone } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { getGoogleMapsApiKey, subscribeSupabaseConfig } from '../lib/supabase';
import {
  COOKIE_CONSENT_CHANGED_EVENT,
  hasPreferencesConsent,
  openCookieSettings,
} from './CookieConsentBanner';
import type { StoreBranch } from '../types';

function BranchAdvancedMarker({
  branch,
  isSelected,
  onSelect,
}: {
  branch: StoreBranch;
  isSelected: boolean;
  onSelect: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const pos = {
    lat: typeof branch.lat === 'number' ? branch.lat : 7.3863,
    lng: typeof branch.lng === 'number' ? branch.lng : 3.8763,
  };

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={pos}
        title={branch.label || branch.name}
        onClick={onSelect}
      >
        <Pin
          background={branch.isHeadOffice ? '#15803d' : '#ea580c'}
          borderColor="#ffffff"
          glyphColor="#ffffff"
          scale={isSelected ? 1.25 : 1.05}
        />
      </AdvancedMarker>

      {isSelected && marker && (
        <InfoWindow anchor={marker} onCloseClick={onSelect} maxWidth={280}>
          <div className="p-1 text-slate-900">
            <p className="font-bold text-sm text-emerald-800 mb-1">
              OFFNOT ENERGY — {branch.label || branch.name}
            </p>
            <p className="text-xs text-slate-600 mb-1.5">{branch.address}</p>
            <p className="text-xs font-medium text-slate-800 mb-2">Tel: {branch.phone}</p>
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                branch.address
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-semibold text-orange-600 hover:underline"
            >
              Open Directions
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

/**
 * Custom HTML pin using OverlayView when no Cloud-configured Map ID is provided,
 * avoiding both deprecated google.maps.Marker and failing DEMO_MAP_ID config requests.
 */
function BranchOverlayPin({
  branch,
  isSelected,
  onSelect,
}: {
  branch: StoreBranch;
  isSelected: boolean;
  onSelect: () => void;
}) {
  const map = useMap();
  const mapsLib = useMapsLibrary('maps');
  const pos = {
    lat: typeof branch.lat === 'number' ? branch.lat : 7.3863,
    lng: typeof branch.lng === 'number' ? branch.lng : 3.8763,
  };

  useEffect(() => {
    if (!map || !mapsLib || typeof google === 'undefined' || !google.maps?.OverlayView) {
      return;
    }

    class PinOverlay extends google.maps.OverlayView {
      private container: HTMLButtonElement | null = null;

      onAdd() {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.title = branch.label || branch.name;
        btn.setAttribute('aria-label', branch.label || branch.name);
        btn.style.position = 'absolute';
        btn.style.transform = 'translate(-50%, -100%)';
        btn.style.cursor = 'pointer';
        btn.style.border = 'none';
        btn.style.background = 'transparent';
        btn.style.padding = '0';
        btn.style.zIndex = isSelected ? '20' : '10';

        const bg = branch.isHeadOffice ? '#047857' : '#ea580c';
        const ring = isSelected ? '0 0 0 4px rgba(4,120,87,0.22)' : '0 4px 10px rgba(0,0,0,0.28)';
        const scale = isSelected ? 'scale(1.12)' : 'scale(1)';

        const badge = document.createElement('span');
        badge.style.display = 'inline-flex';
        badge.style.alignItems = 'center';
        badge.style.gap = '4px';
        badge.style.padding = '5px 10px';
        badge.style.borderRadius = '9999px';
        badge.style.background = bg;
        badge.style.color = '#ffffff';
        badge.style.border = '2px solid #ffffff';
        badge.style.fontSize = '11px';
        badge.style.fontWeight = '700';
        badge.style.whiteSpace = 'nowrap';
        badge.style.boxShadow = ring;
        badge.style.transform = scale;
        badge.textContent = branch.name;

        const stem = document.createElement('span');
        stem.style.display = 'block';
        stem.style.width = '0';
        stem.style.height = '0';
        stem.style.margin = '0 auto';
        stem.style.borderLeft = '6px solid transparent';
        stem.style.borderRight = '6px solid transparent';
        stem.style.borderTop = `7px solid ${bg}`;

        btn.appendChild(badge);
        btn.appendChild(stem);
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          onSelect();
        });

        this.container = btn;
        const panes = this.getPanes();
        panes?.overlayMouseTarget.appendChild(btn);
      }

      draw() {
        if (!this.container) return;
        const projection = this.getProjection();
        if (!projection) return;
        const point = projection.fromLatLngToDivPixel(new google.maps.LatLng(pos.lat, pos.lng));
        if (point) {
          this.container.style.left = `${point.x}px`;
          this.container.style.top = `${point.y}px`;
        }
      }

      onRemove() {
        if (this.container?.parentNode) {
          this.container.parentNode.removeChild(this.container);
        }
        this.container = null;
      }
    }

    const overlay = new PinOverlay();
    overlay.setMap(map);
    return () => {
      overlay.setMap(null);
    };
  }, [map, mapsLib, branch.name, branch.label, branch.isHeadOffice, pos.lat, pos.lng, isSelected, onSelect]);

  return (
    <>
      {isSelected && (
        <InfoWindow position={pos} pixelOffset={[0, -34]} onCloseClick={onSelect} maxWidth={280}>
          <div className="p-1 text-slate-900">
            <p className="font-bold text-sm text-emerald-800 mb-1">
              OFFNOT ENERGY — {branch.label || branch.name}
            </p>
            <p className="text-xs text-slate-600 mb-1.5">{branch.address}</p>
            <p className="text-xs font-medium text-slate-800 mb-2">Tel: {branch.phone}</p>
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                branch.address
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-semibold text-orange-600 hover:underline"
            >
              Open Directions
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function MapCapabilityGuard({
  children,
  fallback,
}: {
  children: React.ReactNode;
  fallback: React.ReactNode;
}) {
  const map = useMap();
  const [advancedSupported, setAdvancedSupported] = useState(false);

  useEffect(() => {
    if (!map) return;
    const syncCapabilities = () => {
      const caps = map.getMapCapabilities?.();
      setAdvancedSupported(Boolean(caps?.isAdvancedMarkersAvailable));
    };
    syncCapabilities();
    const listener = map.addListener?.('mapcapabilities_changed', syncCapabilities);
    return () => {
      listener?.remove?.();
    };
  }, [map]);

  return <>{advancedSupported ? children : fallback}</>;
}

function BranchStaticFallback({
  branch,
  showConsentPrompt,
}: {
  branch: StoreBranch;
  showConsentPrompt: boolean;
}) {
  return (
    <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-slate-50 dark:bg-slate-900">
      <MapPin className="w-8 h-8 text-emerald-700 dark:text-emerald-400 mb-2" aria-hidden="true" />
      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-1">
        OFFNOT ENERGY — {branch.label || branch.name}
      </p>
      <p className="text-xs text-slate-600 dark:text-slate-300 max-w-md mb-4">
        {branch.address}
      </p>
      {showConsentPrompt && (
        <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mb-4">
          Interactive Google Maps are paused until you allow preference cookies.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-center gap-2.5">
        {showConsentPrompt && (
          <button
            type="button"
            onClick={() => openCookieSettings()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-emerald-700 text-emerald-800 dark:text-emerald-300 dark:border-emerald-500 text-xs font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition-colors cursor-pointer"
          >
            Enable Interactive Map
          </button>
        )}
        <a
          href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
            branch.address
          )}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 transition-colors"
        >
          View Branch on Google Maps
          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}

function BranchInteractiveMap({
  branches,
  selectedBranch,
  selectedId,
  setSelectedId,
  centerPos,
  configuredMapId,
}: {
  branches: StoreBranch[];
  selectedBranch: StoreBranch;
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
  centerPos: { lat: number; lng: number };
  configuredMapId: string;
}) {
  const isLoaded = useApiIsLoaded();

  if (!isLoaded) {
    return <BranchStaticFallback branch={selectedBranch} showConsentPrompt={false} />;
  }

  return (
    <Map
      {...(configuredMapId ? { mapId: configuredMapId } : {})}
      defaultCenter={{ lat: 7.368, lng: 3.864 }}
      center={centerPos}
      defaultZoom={12}
      gestureHandling="greedy"
      internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
      style={{ width: '100%', height: '100%' }}
    >
      {configuredMapId ? (
        <MapCapabilityGuard
          fallback={
            <>
              {branches.map((branch) => (
                <BranchOverlayPin
                  key={branch.id}
                  branch={branch}
                  isSelected={selectedBranch.id === branch.id}
                  onSelect={() => setSelectedId(selectedId === branch.id ? null : branch.id)}
                />
              ))}
            </>
          }
        >
          {branches.map((branch) => (
            <BranchAdvancedMarker
              key={branch.id}
              branch={branch}
              isSelected={selectedBranch.id === branch.id}
              onSelect={() => setSelectedId(selectedId === branch.id ? null : branch.id)}
            />
          ))}
        </MapCapabilityGuard>
      ) : (
        branches.map((branch) => (
          <BranchOverlayPin
            key={branch.id}
            branch={branch}
            isSelected={selectedBranch.id === branch.id}
            onSelect={() => setSelectedId(selectedId === branch.id ? null : branch.id)}
          />
        ))
      )}
    </Map>
  );
}

export function BranchMap() {
  const { storeSettings } = useStore();
  const branches = storeSettings.branches || [];
  const [apiKey, setApiKey] = useState(() => getGoogleMapsApiKey());
  const [prefsConsent, setPrefsConsent] = useState(() => hasPreferencesConsent());
  const configuredMapId = import.meta.env.VITE_GOOGLE_MAPS_MAP_ID?.trim() || '';
  const [selectedId, setSelectedId] = useState<string | null>(branches[0]?.id || null);

  useEffect(() => {
    setApiKey(getGoogleMapsApiKey());
    const unsubConfig = subscribeSupabaseConfig(() => {
      setApiKey(getGoogleMapsApiKey());
    });
    const onConsentChange = () => setPrefsConsent(hasPreferencesConsent());
    window.addEventListener(COOKIE_CONSENT_CHANGED_EVENT, onConsentChange);
    return () => {
      unsubConfig();
      window.removeEventListener(COOKIE_CONSENT_CHANGED_EVENT, onConsentChange);
    };
  }, []);

  if (branches.length === 0) {
    return null;
  }

  const selectedBranch = branches.find((b) => b.id === selectedId) || branches[0];
  const centerPos = {
    lat: typeof selectedBranch.lat === 'number' ? selectedBranch.lat : 7.368,
    lng: typeof selectedBranch.lng === 'number' ? selectedBranch.lng : 3.864,
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
      <div className="lg:col-span-5 flex flex-col gap-4">
        {branches.map((branch) => {
          const active = selectedBranch.id === branch.id;
          return (
            <button
              key={branch.id}
              type="button"
              onClick={() => setSelectedId(branch.id)}
              className={`text-left p-5 rounded-xl border transition-colors cursor-pointer ${
                active
                  ? 'border-emerald-700 dark:border-emerald-500 bg-emerald-50/60 dark:bg-emerald-950/40 shadow-sm'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold text-orange-600 dark:text-orange-400 mb-1">
                    {branch.isHeadOffice ? 'Head Office' : 'Branch Office'} · {branch.name}
                  </p>
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 mb-1.5">
                    OFFNOT ENERGY — {branch.label || branch.name}
                  </h3>
                </div>
                <MapPin
                  aria-hidden="true"
                  className={`w-5 h-5 shrink-0 ${
                    active ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'
                  }`}
                />
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-300 mb-3">{branch.address}</p>
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700 dark:text-slate-300 font-medium">
                <span className="inline-flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                  {branch.phone}
                </span>
                {branch.hours && <span>{branch.hours}</span>}
              </div>
            </button>
          );
        })}
      </div>

      <div className="lg:col-span-7">
        <div className="w-full h-[320px] sm:h-[380px] rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 relative">
          {apiKey && prefsConsent ? (
            <APIProvider
              apiKey={apiKey}
              language="en"
              region="NG"
              libraries={['places', 'marker']}
              onError={(err) => console.warn('Google Maps script notice:', err)}
            >
              <BranchInteractiveMap
                branches={branches}
                selectedBranch={selectedBranch}
                selectedId={selectedId}
                setSelectedId={setSelectedId}
                centerPos={centerPos}
                configuredMapId={configuredMapId}
              />
            </APIProvider>
          ) : (
            <BranchStaticFallback
              branch={selectedBranch}
              showConsentPrompt={Boolean(apiKey && !prefsConsent)}
            />
          )}
        </div>
      </div>
    </div>
  );
}
