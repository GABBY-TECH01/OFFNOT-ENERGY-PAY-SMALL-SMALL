import React, { useState } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Map,
  Pin,
  useAdvancedMarkerRef,
  useApiIsLoaded,
} from '@vis.gl/react-google-maps';
import { ExternalLink, MapPin, Phone } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { StoreBranch } from '../types';

function BranchMarker({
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

export function BranchMap() {
  const { storeSettings } = useStore();
  const branches = storeSettings.branches || [];
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';
  const isLoaded = useApiIsLoaded();
  const [selectedId, setSelectedId] = useState<string | null>(branches[0]?.id || null);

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
                  className={`w-5 h-5 shrink-0 ${
                    active ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'
                  }`}
                />
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-300 mb-3">{branch.address}</p>
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700 dark:text-slate-300 font-medium">
                <span className="inline-flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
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
          {apiKey && isLoaded ? (
            <Map
              mapId="DEMO_MAP_ID"
              defaultCenter={{ lat: 7.368, lng: 3.864 }}
              center={centerPos}
              defaultZoom={12}
              gestureHandling="greedy"
              internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
              style={{ width: '100%', height: '100%' }}
            >
              {branches.map((branch) => (
                <BranchMarker
                  key={branch.id}
                  branch={branch}
                  isSelected={selectedBranch.id === branch.id}
                  onSelect={() => setSelectedId(selectedId === branch.id ? null : branch.id)}
                />
              ))}
            </Map>
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-slate-50 dark:bg-slate-900">
              <MapPin className="w-8 h-8 text-emerald-700 dark:text-emerald-400 mb-2" />
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-1">
                OFFNOT ENERGY — {selectedBranch.label || selectedBranch.name}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mb-4">
                {selectedBranch.address}
              </p>
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                  selectedBranch.address
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 transition-colors"
              >
                View Branch on Google Maps
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
