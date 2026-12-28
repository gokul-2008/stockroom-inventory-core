import React, { useState } from 'react';
import { BookOpen, HelpCircle, LifeBuoy, ShieldCheck } from 'lucide-react';
import { PageHeader } from '../../components/common/StateViews';
import { useAppContext } from '../../context/AppContext';

const SOP_ARTICLES = [
  {
    title: 'Inbound Receiving & Over-Receiving Controls',
    summary:
      'All purchase orders must be verified at the destination warehouse dock. Partial deliveries keep the PO open; entering received + damaged quantities exceeding remaining ordered units is blocked automatically.',
  },
  {
    title: 'Two-Step Inter-Location Transfers & Discrepancy Handling',
    summary:
      'Transfers require Request → Approval → Dispatch (moving stock to In-Transit) → Receipt Confirmation. If fewer units arrive than dispatched, enter the exact physical quantity received so the variance is logged for investigation.',
  },
  {
    title: 'Physical Stock Counts & Supervisor Approval',
    summary:
      'Submitted physical counts remain in Pending Approval until reviewed. Unapproved counts never alter posted inventory balances; approval posts an immutable Stock Adjustment entry to the Stock Ledger.',
  },
  {
    title: 'Faulty & Demo Stock Unit Segregation',
    summary:
      'Faulty units registered in the Service Centre and Demo Stock (Non-Saleable) units are excluded from Available Saleable Stock to prevent accidental order allocation.',
  },
];

export const HelpSupportPage: React.FC = () => {
  const { pushToast } = useAppContext();
  const [subject, setSubject] = useState('');
  const [details, setDetails] = useState('');

  const handleSupportSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !details.trim()) return;
    pushToast({
      tone: 'success',
      title: 'Support inquiry logged',
      description: 'Operations support team notified with your workstation context.',
    });
    setSubject('');
    setDetails('');
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="SOPs & Escalation Desk"
        icon={<HelpCircle className="h-5 w-5" />}
        accentHex="#176B52"
        title="Help & Operational Support"
        subtitle="Standard operating procedures, inventory governance rules, and internal escalation contacts for Zenmark Digital."
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <section className="space-y-4 lg:col-span-7">
          <div className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-5">
            <h2 className="mb-4 flex items-center gap-2 font-display text-sm font-semibold text-[#20232C]">
              <BookOpen className="h-4 w-4 text-[#176B52]" aria-hidden="true" />
              <span>Operational Standard Operating Procedures</span>
            </h2>
            <div className="divide-y divide-[#DDDCD2]">
              {SOP_ARTICLES.map((art) => (
                <div key={art.title} className="py-3.5 first:pt-0 last:pb-0">
                  <h3 className="text-[13px] font-semibold text-[#20232C]">{art.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-[#5B635E]">
                    {art.summary}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-5 text-xs">
            <h2 className="mb-2.5 flex items-center gap-2 font-display text-sm font-semibold text-[#20232C]">
              <ShieldCheck className="h-4 w-4 text-[#176B52]" aria-hidden="true" />
              <span>Data Integrity Guarantees</span>
            </h2>
            <ul className="list-disc space-y-2 pl-4 leading-relaxed text-[#5B635E]">
              <li>Stock balances cannot be edited directly; every delta requires an auditable transaction.</li>
              <li>Stock Ledger entries and Activity Log records are permanently immutable.</li>
              <li>SKU and IMEI / Serial identifiers enforce global uniqueness per company.</li>
              <li>Import files are validated with idempotency hashing to prevent duplicate inventory ingestion.</li>
            </ul>
          </div>
        </section>

        <section className="lg:col-span-5">
          <div className="rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-5 text-xs text-[#20232C]">
            <h2 className="mb-1 flex items-center gap-2 font-display text-sm font-semibold text-[#20232C]">
              <LifeBuoy className="h-4 w-4 text-[#176B52]" aria-hidden="true" />
              <span>Report an Operational Issue</span>
            </h2>
            <p className="mb-4 leading-relaxed text-[#5B635E]">
              Escalate scanner sync issues, missing transfer seals, or permission requests.
            </p>
            <form onSubmit={handleSupportSubmit} className="space-y-3.5">
              <div>
                <label className="mb-1 block font-medium text-[#20232C]">Subject</label>
                <input
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="e.g. Barcode scanner prefix mismatch at WH-LKO-00"
                  className="h-9 w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-3 text-xs text-[#20232C] placeholder:text-[#69716B] focus:border-[#176B52] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#20232C]">Details &amp; Reference ID</label>
                <textarea
                  required
                  rows={4}
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  placeholder="Include PO, Transfer, or IMEI reference if applicable..."
                  className="w-full rounded-md border border-[#DDDCD2] bg-[#F5F2EA] p-2.5 text-xs text-[#20232C] placeholder:text-[#69716B] focus:border-[#176B52] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="h-9 w-full rounded-md bg-[#176B52] px-4 font-semibold text-[#FCFBF8] transition-colors hover:bg-[#135944]"
              >
                Submit Support Ticket
              </button>
            </form>
          </div>
        </section>
      </div>
    </div>
  );
};
