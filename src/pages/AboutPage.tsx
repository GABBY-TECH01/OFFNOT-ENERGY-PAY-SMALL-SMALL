import React from 'react';
import { ArrowRight, CheckCircle2, MapPin } from 'lucide-react';
import { BranchMap } from '../components/BranchMap';
import { SocialLinks } from '../components/SocialLinks';
import { useStore } from '../context/StoreContext';
import type { PageRoute } from '../types';

interface AboutPageProps {
  onNavigate: (route: PageRoute) => void;
}

export function AboutPage({ onNavigate }: AboutPageProps) {
  const { logoUrl, storeSettings } = useStore();
  const tagline = storeSettings.companyTagline || 'CLEAN ENERGY, STRONGER TOMORROW.';
  const branches = storeSettings.branches || [];
  return (
    <div className="w-full max-w-[1760px] mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-12 space-y-14">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
        <div className="lg:col-span-7 space-y-4">
          <p className="text-xs font-bold tracking-wider text-orange-600 dark:text-orange-400 uppercase">
            About OFFNOT ENERGY
          </p>
          <h1 className="text-2xl sm:text-4xl font-extrabold text-slate-900 dark:text-white uppercase">
            {tagline}
          </h1>
          <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed">
            Headquartered in Ibadan, Oyo State, Nigeria, OFFNOT ENERGY is a commercial renewable
            energy company dedicated to solar system sales, inverter and battery distribution,
            solar accessories, electrical protection devices, and professional installation across
            Nigeria.
          </p>
          <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed">
            To help families and businesses transition away from noisy, high-cost fuel generators,
            OFFNOT ENERGY operates a structured instalment purchase program allowing customers to
            spread solar packages and eligible hardware weekly (1–52 weeks) or monthly (1–12 months),
            with guaranteed professional installation upon verified full payment.
          </p>
          <div className="pt-3 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => onNavigate('packages')}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 cursor-pointer"
            >
              Explore Solar Packages
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('contact')}
              className="px-5 py-3 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-sm font-bold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Contact Our Branches
            </button>
          </div>
        </div>

        <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 flex flex-col items-center text-center">
          <img
            src={logoUrl}
            alt="OFFNOT ENERGY Official Logo"
            className="h-36 w-auto object-contain mb-4 rounded-xl bg-white p-2"
          />
          <p className="text-sm font-bold text-slate-900 dark:text-white">OFFNOT ENERGY</p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4">
            Ibadan, Oyo State, Nigeria · Wholesale, Retail &amp; Installation
          </p>
          <SocialLinks variant="icons" className="justify-center" />
        </div>
      </div>

      {/* Pillars */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {[
          {
            title: 'Genuine Equipment Only',
            desc: 'Every inverter, lithium battery, tubular battery, solar panel, and surge protection device is verified for Nigerian grid and tropical conditions.',
          },
          {
            title: 'Flexible Weekly & Monthly Plans',
            desc: 'Customers can pay once with 0% service charge or spread payments weekly (1–52 weeks) or monthly (1–12 months) with transparent milestone tracking.',
          },
          {
            title: `${branches.length || 2} Active Service Branches`,
            desc:
              branches.length > 0
                ? branches.map((b) => `${b.label || b.name}: ${b.address}`).join(' · ')
                : 'Visit our Ibadan offices for live product inspection, wholesale pickup, and technical advice.',
          },
        ].map((card) => (
          <div key={card.title} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-6">
            <CheckCircle2 className="w-5 h-5 text-emerald-700 dark:text-emerald-400 mb-3" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white mb-2">{card.title}</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{card.desc}</p>
          </div>
        ))}
      </div>

      <div>
        <div className="flex items-center gap-2 mb-4">
          <MapPin className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white">Our Branch Locations</h2>
        </div>
        <BranchMap />
      </div>
    </div>
  );
}
