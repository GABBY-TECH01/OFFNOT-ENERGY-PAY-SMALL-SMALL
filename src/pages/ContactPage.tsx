import React, { useState } from 'react';
import { CheckCircle2, Mail, MessageCircle, Phone, Send } from 'lucide-react';
import { BranchMap } from '../components/BranchMap';
import { SocialLinks } from '../components/SocialLinks';
import { useStore } from '../context/StoreContext';
import { buildWhatsAppLink } from '../utils/instalments';
import {
  sanitizeEmail,
  sanitizePhone,
  sanitizeSingleLine,
  sanitizeText,
} from '../utils/sanitize';

export function ContactPage() {
  const { submitInquiry, storeSettings } = useStore();
  const branches = storeSettings.branches || [];
  const supportPhone = sanitizePhone(storeSettings.supportPhone || '07047053453') || '07047053453';
  const supportWa = sanitizePhone(storeSettings.supportWhatsApp || supportPhone) || supportPhone;
  const supportEmail = sanitizeEmail(storeSettings.supportEmail || 'offnotenergy@gmail.com') || 'offnotenergy@gmail.com';
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [branch, setBranch] = useState(branches[0]?.name || 'Dugbe Branch');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSent(false);
    const cleanName = sanitizeSingleLine(name, 120);
    const cleanEmail = sanitizeEmail(email).slice(0, 160);
    const cleanPhone = sanitizePhone(phone);
    const cleanBranch = sanitizeSingleLine(branch, 80);
    const cleanMessage = sanitizeText(message, 2000);

    if (!cleanName) {
      setError('Please enter your full name.');
      return;
    }
    if (cleanPhone.length < 5) {
      setError('Please enter a valid phone number (at least 5 digits).');
      return;
    }
    if (cleanMessage.length < 5) {
      setError('Please write a message of at least 5 characters.');
      return;
    }
    setSubmitting(true);
    try {
      await submitInquiry({
        name: cleanName,
        email: cleanEmail,
        phone: cleanPhone,
        branch: cleanBranch,
        serviceType: 'General Contact Inquiry',
        message: cleanMessage,
      });
      setSent(true);
      setName('');
      setEmail('');
      setPhone('');
      setMessage('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send message.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="w-full max-w-[1760px] mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-12 space-y-12">
      <div>
        <p className="text-xs font-bold tracking-wider text-emerald-700 dark:text-emerald-400 uppercase mb-2">
          Contact OFFNOT ENERGY
        </p>
        <h1 className="text-2xl sm:text-4xl font-extrabold text-slate-900 dark:text-white mb-3">
          Speak With Customer Service or Visit Our Ibadan Branches
        </h1>
        <p className="text-base text-slate-600 dark:text-slate-300 max-w-2xl">
          Reach our support desk for solar package quotes, instalment application inquiries, payment
          verification, or technical installation support.
        </p>
      </div>

      {/* Official Contact Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <Phone className="w-5 h-5 text-emerald-700 dark:text-emerald-400 mb-3" />
          <h2 className="text-base font-bold text-slate-900 dark:text-white mb-2">Official Phone Lines</h2>
          <ul className="text-sm text-slate-700 dark:text-slate-300 space-y-1.5">
            <li>
              <strong>Customer Service:</strong> {supportPhone}
            </li>
            {branches.map((b) => (
              <li key={b.id}>
                <strong>{b.label || b.name}:</strong> {b.phone}
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <Mail className="w-5 h-5 text-orange-600 dark:text-orange-400 mb-3" />
          <h2 className="text-base font-bold text-slate-900 dark:text-white mb-2">Official Email</h2>
          <a
            href={`mailto:${supportEmail}`}
            className="text-sm font-semibold text-emerald-700 dark:text-emerald-400 hover:underline break-all"
          >
            {supportEmail}
          </a>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">
            For order documentation, quotes, wholesale partnerships, and after-sales support.
          </p>
        </div>

        <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 p-6 flex flex-col justify-between">
          <div>
            <MessageCircle className="w-5 h-5 text-emerald-700 dark:text-emerald-400 mb-3" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white mb-1">WhatsApp Support Desk</h2>
            <p className="text-sm text-slate-700 dark:text-slate-300 mb-4">
              Chat directly with our sales &amp; technical desk on WhatsApp.
            </p>
          </div>
          <a
            href={buildWhatsAppLink('Hello OFFNOT ENERGY, I need assistance with solar solutions.', supportWa)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 w-full py-2.5 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800"
          >
            <MessageCircle className="w-4 h-4" />
            Open WhatsApp ({supportPhone})
          </a>
        </div>
      </div>

      {/* Official Social Media */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
        <h2 className="text-base font-bold text-slate-900 dark:text-white mb-1">Follow OFFNOT ENERGY Online</h2>
        <p className="text-xs text-slate-600 dark:text-slate-400 mb-4">
          Tap any official social media logo below to visit our page directly for updates, installations, and promotions.
        </p>
        <SocialLinks variant="cards" />
      </div>

      {/* Interactive Branch Map */}
      <div>
        <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-4">Ibadan Branch Locations</h2>
        <BranchMap />
      </div>

      {/* Contact Form */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-6 sm:p-8 max-w-3xl">
        <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-2">Send Us a Message</h2>
        <p className="text-sm text-slate-600 dark:text-slate-300 mb-6">
          Your message goes directly to our staff portal for fast response.
        </p>

        {sent && (
          <div className="mb-5 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/50 p-4 flex items-center gap-2.5 text-sm text-emerald-900 dark:text-emerald-200">
            <CheckCircle2 className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0" />
            <span>Message sent successfully. Our team will reach out to you shortly.</span>
          </div>
        )}
        {error && (
          <div className="mb-4 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 p-3 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="contact-name" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Full Name *
              </label>
              <input
                id="contact-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Full Name"
                className="w-full px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="contact-phone" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Phone Number *
              </label>
              <input
                id="contact-phone"
                required
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Phone Number (e.g. 0803...)"
                className="w-full px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="contact-email" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Email Address *
              </label>
              <input
                id="contact-email"
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email Address"
                className="w-full px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="contact-branch" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Branch / Desk
              </label>
              <select
                id="contact-branch"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                className="w-full px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.name}>
                    {b.label || b.name} — {b.address}
                  </option>
                ))}
                <option value="Customer Service">General Customer Service</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="contact-message" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Message *
            </label>
            <textarea
              id="contact-message"
              required
              rows={4}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="How can OFFNOT ENERGY assist you?"
              className="w-full px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            By submitting this form, you agree that OFFNOT ENERGY may process your contact details
            solely to respond to your inquiry in accordance with our Privacy Policy (NDPA 2023).
          </p>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
          >
            <Send className="w-4 h-4" />
            {submitting ? 'Sending...' : 'Send Message'}
          </button>
        </form>
      </div>
    </div>
  );
}
