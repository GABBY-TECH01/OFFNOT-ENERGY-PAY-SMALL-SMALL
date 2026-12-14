import React from 'react';
import { MessageCircle } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { buildWhatsAppLink } from '../utils/instalments';

export function WhatsAppWidget() {
  const { storeSettings } = useStore();
  const supportPhone = storeSettings.supportPhone || '07047053453';
  const supportWa = storeSettings.supportWhatsApp || supportPhone;
  const url = buildWhatsAppLink(
    'Hello OFFNOT ENERGY Customer Service, I would like information about your solar packages and instalment plans.',
    supportWa
  );

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Chat with OFFNOT ENERGY on WhatsApp"
      className="fixed bottom-[4.25rem] md:bottom-5 right-3 md:right-5 z-40 inline-flex items-center justify-center md:gap-2 w-11 h-11 md:w-auto md:h-auto md:px-4 md:py-3 rounded-full bg-emerald-700 text-white shadow-lg hover:bg-emerald-800 transition-transform hover:-translate-y-0.5 no-print"
    >
      <MessageCircle className="w-5 h-5" />
      <span className="hidden md:inline text-xs sm:text-sm font-semibold whitespace-nowrap">
        WhatsApp · {supportPhone}
      </span>
    </a>
  );
}
