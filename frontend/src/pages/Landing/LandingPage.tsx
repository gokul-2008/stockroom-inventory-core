import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  BarChart3,
  Boxes,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Compass,
  Layers,
  Lock,
  Menu,
  PackageCheck,
  ScanBarcode,
  ShieldCheck,
  Smartphone,
  Truck,
  Warehouse,
  Wrench,
  X,
} from 'lucide-react';
import { MEDIA_ASSETS } from '../../data/sampleData';
import { AmbientVideo, SafeImage } from '../../components/common/MediaAssets';
import { Modal } from '../../components/common/Modal';

const NAV_LINKS = [
  { id: 'overview', label: 'Overview', href: '#overview' },
  { id: 'inventory', label: 'Inventory', href: '#inventory' },
  { id: 'operations', label: 'Operations', href: '#operations' },
  { id: 'features', label: 'Features', href: '#features' },
  { id: 'about', label: 'About', href: '#about' },
];

const HERO_CAPABILITY_STRIP = [
  {
    title: 'Centralized Inventory',
    detail: 'Single unified ledger across central hub & branches',
    icon: Boxes,
    primaryColor: '#3457D5',
    secondaryColor: '#36A6A0',
  },
  {
    title: 'Product and IMEI Tracking',
    detail: 'Serial & IMEI custody verified at every scan',
    icon: ScanBarcode,
    primaryColor: '#176B52',
    secondaryColor: '#3457D5',
  },
  {
    title: 'Smart Stock Transfers',
    detail: 'Two-step dispatch & arrival shortage audit',
    icon: ArrowLeftRight,
    primaryColor: '#D96B32',
    secondaryColor: '#D5A52E',
  },
  {
    title: 'Verified Receiving',
    detail: 'PO matching with over-receipt protection',
    icon: PackageCheck,
    primaryColor: '#36A6A0',
    secondaryColor: '#176B52',
  },
  {
    title: 'Multi-Location Visibility',
    detail: 'Real-time Available, Reserved & Transit pools',
    icon: Layers,
    primaryColor: '#5946B8',
    secondaryColor: '#A995E8',
  },
];

const PREVIEW_DISTRIBUTION = [
  { label: 'Smartphones', units: 540, pct: 82, color: '#3457D5' },
  { label: 'Laptops', units: 268, pct: 58, color: '#36A6A0' },
  { label: 'Televisions', units: 124, pct: 36, color: '#D96B32' },
  { label: 'Accessories', units: 550, pct: 88, color: '#5946B8' },
];

const PLATFORM_CAPABILITIES = [
  {
    title: 'Inventory Management',
    kicker: 'Real-Time Balances',
    description:
      'Maintain strict separation across Available, Reserved, Demo Stock, In-Transit, and Damaged quantities at every location.',
    icon: Boxes,
    accent: '#3457D5',
    image: MEDIA_ASSETS.warehouse.shelvingRacks,
    imageAlt: 'Organized industrial electronics warehouse shelving racks',
    featured: true,
  },
  {
    title: 'Receiving Operations',
    kicker: 'PO & Dock Verification',
    description:
      'Verify supplier deliveries against purchase orders, capture IMEI/serial ranges on arrival, and flag damaged cartons cleanly.',
    icon: PackageCheck,
    accent: '#176B52',
    image: MEDIA_ASSETS.warehouse.logisticsDispatch,
    imageAlt: 'Electronics logistics bay prepared for inbound purchase order receiving',
    featured: true,
  },
  {
    title: 'Product Registry',
    kicker: 'SKU & Identifier Rules',
    description:
      'Configure model variants, SKU codes, barcodes, and serialized IMEI/SN or batch tracking policies centrally.',
    icon: Smartphone,
    accent: '#D5A52E',
  },
  {
    title: 'Stock Transfers',
    kicker: 'Audited Inter-Branch Transit',
    description:
      'Govern every handoff through Request, Approval, Dispatch, In-Transit, and Destination Confirmation with shortage logging.',
    icon: Truck,
    accent: '#D96B32',
  },
  {
    title: 'Stock Counts',
    kicker: 'Supervisor-Gated Audits',
    description:
      'Execute physical shelf counts by branch and hold all ledger variance adjustments behind explicit supervisor sign-off.',
    icon: ClipboardCheck,
    accent: '#5946B8',
  },
  {
    title: 'Service Centre',
    kicker: 'RMA & Fault Isolation',
    description:
      'Quarantine faulty hardware away from saleable inventory and monitor warranty repair lifecycles until verified return.',
    icon: Wrench,
    accent: '#B83F78',
  },
  {
    title: 'Organisation Management',
    kicker: 'Company & Branch Scope',
    description:
      'Structure central warehouses, retail branches, and role-based employee assignments within strict tenant boundaries.',
    icon: Building2,
    accent: '#4A2C5A',
  },
  {
    title: 'Reports and Analytics',
    kicker: '9 Audit-Ready Exports',
    description:
      'Filter stock valuation, movement throughput, discrepancies, and low-stock shortfalls with one-click CSV and XLSX export.',
    icon: BarChart3,
    accent: '#36A6A0',
  },
];

const WORKFLOW_STAGES = [
  {
    step: '01',
    verb: 'RECEIVE',
    title: 'Verify Inbound Stock',
    detail: 'Match deliveries against open POs and capture unit identifiers at the dock.',
    accent: '#176B52',
    icon: PackageCheck,
  },
  {
    step: '02',
    verb: 'STORE',
    title: 'Segment Stock Pools',
    detail: 'Isolate Available, Reserved, Demo Stock, and Quarantine balances automatically.',
    accent: '#3457D5',
    icon: Warehouse,
  },
  {
    step: '03',
    verb: 'TRANSFER',
    title: 'Authorize & Dispatch',
    detail: 'Move stock cleanly from central hub to retail stores with arrival confirmation.',
    accent: '#D96B32',
    icon: ArrowLeftRight,
  },
  {
    step: '04',
    verb: 'TRACK',
    title: 'Reconcile & Audit',
    detail: 'Monitor cycle counts, RMA tickets, and immutable ledger history in real time.',
    accent: '#5946B8',
    icon: BarChart3,
  },
];

const NETWORK_CLUSTERS = [
  {
    id: 'central',
    code: 'HUB-00',
    label: 'Central Distribution Hub',
    role: 'Primary Receiving & Bulk Dispatch',
    available: 541,
    reserved: 51,
    inTransit: 0,
    demo: 0,
    damaged: 7,
  },
  {
    id: 'cluster-a',
    code: 'REG-A (01–04)',
    label: 'Retail Store Cluster A',
    role: '4 Connected Showroom Branches',
    available: 150,
    reserved: 10,
    inTransit: 0,
    demo: 6,
    damaged: 1,
  },
  {
    id: 'cluster-b',
    code: 'REG-B (01–04)',
    label: 'Retail Store Cluster B',
    role: '4 Connected Showroom Branches',
    available: 45,
    reserved: 8,
    inTransit: 16,
    demo: 5,
    damaged: 2,
  },
];

const TRACEABILITY_CATEGORIES = [
  {
    name: 'Smartphones',
    policy: 'IMEI Custody',
    sampleSku: 'ZMD-PHN-A16P-256-OBS',
    sampleSerial: 'IMEI 358914092811401',
    image: MEDIA_ASSETS.products.Smartphones,
    accent: '#3457D5',
  },
  {
    name: 'Laptops',
    policy: 'Serial Number Custody',
    sampleSku: 'ZMD-LAP-VW14-1TB-CHR',
    sampleSerial: 'SN-VW14-2611-9041',
    image: MEDIA_ASSETS.products.Laptops,
    accent: '#176B52',
  },
  {
    name: 'Televisions',
    policy: 'Panel Serial Custody',
    sampleSku: 'ZMD-TV-LUM65-OLED-BLK',
    sampleSerial: 'SN-LUM65-2610-3318',
    image: MEDIA_ASSETS.products.Televisions,
    accent: '#D96B32',
  },
  {
    name: 'Accessories',
    policy: 'Serial & Batch SKUs',
    sampleSku: 'ZMD-ACC-FLXHUB-9P',
    sampleSerial: 'BATCH-ACC-2026-Q4',
    image: MEDIA_ASSETS.products.Accessories,
    accent: '#D5A52E',
  },
];

export const LandingPage: React.FC = () => {
  const [activeNav, setActiveNav] = useState<string>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [selectedClusterId, setSelectedClusterId] = useState<string>('central');
  const [legalDialog, setLegalDialog] = useState<'PRIVACY' | 'TERMS' | null>(null);

  const [contactEmail, setContactEmail] = useState('');
  const [contactNote, setContactNote] = useState('');
  const [contactError, setContactError] = useState<string | null>(null);
  const [contactSubmitted, setContactSubmitted] = useState(false);

  const selectedCluster =
    NETWORK_CLUSTERS.find((c) => c.id === selectedClusterId) ?? NETWORK_CLUSTERS[0];

  const handleContactSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setContactError(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail.trim())) {
      setContactError('Please enter a valid corporate email address.');
      return;
    }
    if (contactNote.trim().length < 8) {
      setContactError('Please describe your branch access or onboarding inquiry.');
      return;
    }
    setContactSubmitted(true);
    setContactEmail('');
    setContactNote('');
  };

  return (
    <div className="min-h-screen bg-[#F5F2EA] text-[#20232C]">
      {/* PART 3 & PART 4: Slim Announcement Bar + Sticky Midnight Charcoal Navigation */}
      <div className="sticky top-0 z-40">
        <div className="border-b border-[#FCFBF8]/10 bg-[#161922] px-4 py-1.5 text-center">
          <p className="inline-flex items-center justify-center gap-2 font-mono text-[10px] font-medium tracking-[0.14em] text-[#CBD2DF] uppercase sm:text-[11px]">
            <span
              className="inline-block h-2 w-2 shrink-0 rotate-45 bg-[#36A6A0]"
              aria-hidden="true"
            />
            <span className="truncate">
              CONNECTED INVENTORY OPERATIONS | ZENMARK DIGITAL | STOCKROOM PLATFORM
            </span>
          </p>
        </div>

        <header className="border-b border-[#FCFBF8]/10 bg-[#20232C]/95 backdrop-blur-md">
          <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between gap-4 px-4 sm:h-16 sm:gap-8 sm:px-6">
            {/* LEFT: Clean StockRoom Brand Wordmark */}
            <Link
              to="/"
              onClick={() => setActiveNav('overview')}
              className="inline-flex items-center gap-2.5 font-display text-base font-extrabold tracking-[0.14em] text-[#FCFBF8] whitespace-nowrap shrink-0 sm:text-lg"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-md bg-gradient-to-br from-[#3457D5] to-[#176B52] text-[#FCFBF8] shadow-sm">
                <Boxes className="h-4 w-4" aria-hidden="true" />
              </span>
              <span>STOCKROOM</span>
            </Link>

            {/* CENTRE: Single-line Navigation */}
            <nav
              aria-label="Primary navigation"
              className="hidden items-center gap-7 text-xs font-medium text-[#B8C0CE] lg:flex"
            >
              {NAV_LINKS.map((item) => {
                const isActive = activeNav === item.id;
                return (
                  <a
                    key={item.id}
                    href={item.href}
                    onClick={() => setActiveNav(item.id)}
                    className={`relative py-1 transition-colors whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'text-[#FCFBF8] after:absolute after:right-0 after:bottom-0 after:left-0 after:h-[2px] after:bg-[#36A6A0]'
                        : 'hover:text-[#FCFBF8]'
                    }`}
                  >
                    {item.label}
                  </a>
                );
              })}
            </nav>

            {/* RIGHT: Operator Sign In & Get Started */}
            <div className="flex items-center gap-2.5 shrink-0">
              <Link
                to="/login"
                className="hidden h-9 items-center justify-center rounded-md border border-[#FCFBF8]/20 bg-[#FCFBF8]/5 px-3.5 text-xs font-medium text-[#FCFBF8] transition-colors hover:border-[#FCFBF8]/40 hover:bg-[#FCFBF8]/12 sm:inline-flex whitespace-nowrap shrink-0"
              >
                Operator Sign In
              </Link>
              <a
                href="#cta"
                onClick={() => setActiveNav('cta')}
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#3457D5] px-4 text-xs font-semibold text-[#FCFBF8] transition-colors hover:bg-[#176B52] whitespace-nowrap shrink-0"
              >
                <span>Get Started</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
              <button
                type="button"
                onClick={() => setMobileNavOpen((prev) => !prev)}
                aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
                aria-expanded={mobileNavOpen}
                className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#FCFBF8]/15 bg-[#161922] text-[#FCFBF8] lg:hidden"
              >
                {mobileNavOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {mobileNavOpen && (
            <nav
              aria-label="Mobile navigation"
              className="flex flex-col gap-3 border-t border-[#FCFBF8]/10 bg-[#181C25] px-4 py-4 text-xs font-medium text-[#DCE2EE] lg:hidden"
            >
              <div className="flex flex-wrap gap-x-5 gap-y-2.5">
                {NAV_LINKS.map((item) => (
                  <a
                    key={item.id}
                    href={item.href}
                    onClick={() => {
                      setActiveNav(item.id);
                      setMobileNavOpen(false);
                    }}
                    className="py-1 hover:text-[#36A6A0]"
                  >
                    {item.label}
                  </a>
                ))}
              </div>
              <div className="flex items-center gap-2 border-t border-[#FCFBF8]/10 pt-3 sm:hidden">
                <Link
                  to="/login"
                  onClick={() => setMobileNavOpen(false)}
                  className="inline-flex h-10 flex-1 items-center justify-center rounded-md border border-[#FCFBF8]/20 bg-[#FCFBF8]/5 px-3 text-xs font-semibold text-[#FCFBF8]"
                >
                  Operator Sign In
                </Link>
              </div>
            </nav>
          )}
        </header>
      </div>

      <main>
        {/* PART 5 & PART 6: Full-Width Cinematic Warehouse Hero + Split Preview + Capability Strip */}
        <section
          id="overview"
          className="relative overflow-hidden bg-[#111827] text-[#FCFBF8]"
        >
          <div className="absolute inset-0">
            <AmbientVideo
              videoSrc={MEDIA_ASSETS.videos.warehouseOperations}
              posterSrc={MEDIA_ASSETS.warehouse.centralHero}
              alt="Modern electronics distribution warehouse with tall industrial racks and organized inventory"
              className="h-full w-full object-cover"
            />
            <div
              className="absolute inset-0"
              style={{
                background:
                  'linear-gradient(112deg, rgba(17, 24, 39, 0.94) 0%, rgba(32, 35, 44, 0.86) 46%, rgba(23, 107, 82, 0.72) 100%)',
              }}
            />
          </div>

          <div className="relative z-10 mx-auto max-w-[1280px] px-4 pt-12 pb-10 sm:px-6 lg:pt-16 lg:pb-12">
            <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
              {/* LEFT COLUMN: Hero Content */}
              <div className="animate-sr-enter lg:col-span-6">
                <p className="font-mono text-[11px] font-semibold tracking-[0.14em] text-[#36A6A0] uppercase">
                  ZENMARK DIGITAL | ENTERPRISE INVENTORY PLATFORM
                </p>

                <h1 className="mt-4 font-display text-[clamp(2.25rem,4vw,3.5rem)] font-extrabold leading-[1.06] tracking-tight text-[#FCFBF8] [text-wrap:balance]">
                  Every Product.
                  <br />
                  Every Store.
                  <br />
                  <span className="bg-gradient-to-r from-[#7AA2FF] via-[#36A6A0] to-[#D96B32] bg-clip-text text-transparent">
                    One Connected Inventory.
                  </span>
                </h1>

                <p className="mt-5 max-w-xl text-sm leading-relaxed text-[#D7DCE6] sm:text-base">
                  Take complete control of your inventory operations. Track products, monitor warehouse stock, manage transfers, verify receiving and oversee every stock movement from one centralized platform.
                </p>

                <div className="mt-7 flex flex-wrap items-center gap-3.5">
                  <Link
                    to="/login"
                    className="inline-flex h-11 items-center gap-2 rounded-md bg-gradient-to-r from-[#3457D5] to-[#176B52] px-6 text-xs font-semibold tracking-wide text-[#FCFBF8] shadow-lg transition-all duration-200 hover:brightness-110 whitespace-nowrap"
                  >
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Operator Sign In</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                  <a
                    href="#features"
                    className="inline-flex h-11 items-center gap-2 rounded-md border border-[#FCFBF8]/28 bg-[#20232C]/65 px-5 text-xs font-semibold text-[#FCFBF8] backdrop-blur-xs transition-colors hover:border-[#FCFBF8]/55 hover:bg-[#20232C]/90 whitespace-nowrap"
                  >
                    <Compass className="h-3.5 w-3.5 text-[#D5A52E]" aria-hidden="true" />
                    <span>Explore Platform</span>
                  </a>
                </div>
              </div>

              {/* RIGHT COLUMN: Live-Style Inventory Preview Card */}
              <div className="animate-sr-enter lg:col-span-6">
                <div className="rounded-lg border border-[#FCFBF8]/16 bg-[#111827]/85 p-5 shadow-[0_24px_60px_rgba(0,0,0,0.45)] backdrop-blur-md sm:p-6">
                  {/* Preview Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#FCFBF8]/12 pb-3.5">
                    <div className="flex items-center gap-2">
                      <Layers className="h-4 w-4 text-[#36A6A0]" aria-hidden="true" />
                      <span className="font-display text-xs font-bold tracking-wide text-[#FCFBF8]">
                        Inventory Command Overview
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-[#9DA4B3]">
                      Sample Preview – Illustrative Data
                    </span>
                  </div>

                  {/* 4 Key Metrics */}
                  <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-md border border-[#FCFBF8]/10 bg-[#20232C]/80 p-3">
                      <p className="text-[11px] font-medium text-[#B8C0CE]">
                        Total Inventory Units
                      </p>
                      <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#7AA2FF]">
                        1,482
                      </p>
                    </div>
                    <div className="rounded-md border border-[#FCFBF8]/10 bg-[#20232C]/80 p-3">
                      <p className="text-[11px] font-medium text-[#B8C0CE]">
                        Available Stock
                      </p>
                      <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#36A6A0]">
                        1,294
                      </p>
                    </div>
                    <div className="rounded-md border border-[#FCFBF8]/10 bg-[#20232C]/80 p-3">
                      <p className="text-[11px] font-medium text-[#B8C0CE]">
                        In-Transit Stock
                      </p>
                      <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#D96B32]">
                        16
                      </p>
                    </div>
                    <div className="rounded-md border border-[#FCFBF8]/10 bg-[#20232C]/80 p-3">
                      <p className="text-[11px] font-medium text-[#B8C0CE]">
                        Pending Transfers
                      </p>
                      <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#D5A52E]">
                        3
                      </p>
                    </div>
                  </div>

                  {/* Chart + Location Summary */}
                  <div className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-12">
                    {/* Stock Distribution Chart */}
                    <div className="rounded-md border border-[#FCFBF8]/10 bg-[#20232C]/70 p-3.5 sm:col-span-6">
                      <p className="font-mono text-[11px] font-semibold tracking-wider text-[#B8C0CE] uppercase">
                        Stock Distribution
                      </p>
                      <div className="mt-3 space-y-2.5">
                        {PREVIEW_DISTRIBUTION.map((row) => (
                          <div key={row.label} className="space-y-1">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="text-[#E2E6EE]">{row.label}</span>
                              <span className="font-mono font-semibold tabular-nums text-[#FCFBF8]">
                                {row.units}
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#111827]">
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${row.pct}%`,
                                  backgroundColor: row.color,
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Location-wise Stock Summary */}
                    <div className="rounded-md border border-[#FCFBF8]/10 bg-[#20232C]/70 p-3.5 sm:col-span-6">
                      <p className="font-mono text-[11px] font-semibold tracking-wider text-[#B8C0CE] uppercase">
                        Location-Wise Summary
                      </p>
                      <div className="mt-3 divide-y divide-[#FCFBF8]/10 text-[11px]">
                        <div className="flex items-center justify-between py-1.5">
                          <span className="text-[#E2E6EE]">Central Warehouse</span>
                          <span className="font-mono font-semibold tabular-nums text-[#36A6A0]">
                            599 units
                          </span>
                        </div>
                        <div className="flex items-center justify-between py-1.5">
                          <span className="text-[#E2E6EE]">Retail Cluster A</span>
                          <span className="font-mono font-semibold tabular-nums text-[#7AA2FF]">
                            167 units
                          </span>
                        </div>
                        <div className="flex items-center justify-between py-1.5">
                          <span className="text-[#E2E6EE]">Retail Cluster B</span>
                          <span className="font-mono font-semibold tabular-nums text-[#D5A52E]">
                            71 units
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Recent Movement & Low-Stock Alert */}
                  <div className="mt-3.5 grid grid-cols-1 gap-3 sm:grid-cols-12">
                    <div className="flex items-center justify-between gap-2 rounded-md border border-[#FCFBF8]/10 bg-[#20232C]/75 px-3.5 py-2.5 text-[11px] sm:col-span-7">
                      <div className="min-w-0">
                        <p className="font-mono text-[10px] font-semibold text-[#36A6A0] uppercase">
                          Recent Movement
                        </p>
                        <p className="mt-0.5 truncate text-[#E2E6EE]">
                          <span className="font-mono font-semibold text-[#FCFBF8]">
                            GRN-2026-0318
                          </span>{' '}
                          · +25 Aether Pro 16 verified
                        </p>
                      </div>
                      <PackageCheck
                        className="h-4 w-4 shrink-0 text-[#36A6A0]"
                        aria-hidden="true"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded-md border border-[#D96B32]/40 bg-[#D96B32]/14 px-3.5 py-2.5 text-[11px] sm:col-span-5">
                      <div className="min-w-0">
                        <p className="font-mono text-[10px] font-semibold text-[#F4A076] uppercase">
                          Low-Stock Alert
                        </p>
                        <p className="mt-0.5 truncate font-medium text-[#FCFBF8]">
                          6 SKUs below reorder min
                        </p>
                      </div>
                      <AlertTriangle
                        className="h-4 w-4 shrink-0 text-[#D96B32]"
                        aria-hidden="true"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* PART 6: Hero Bottom 5-Item Capability Strip */}
            <div className="mt-10 grid grid-cols-1 gap-3 border-t border-[#FCFBF8]/14 pt-6 sm:grid-cols-2 lg:grid-cols-5">
              {HERO_CAPABILITY_STRIP.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    className="rounded-md border border-[#FCFBF8]/12 bg-[#111827]/72 p-3.5 backdrop-blur-xs transition-colors hover:border-[#FCFBF8]/28"
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md"
                        style={{
                          background: `linear-gradient(135deg, ${item.primaryColor}33, ${item.secondaryColor}22)`,
                          border: `1px solid ${item.primaryColor}55`,
                          color: '#FCFBF8',
                        }}
                      >
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                      <p className="font-display text-xs font-semibold text-[#FCFBF8]">
                        {item.title}
                      </p>
                    </div>
                    <p className="mt-2 text-[11px] leading-relaxed text-[#B8C0CE]">
                      {item.detail}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* PART 7 – SECTION A: Platform Capabilities (8 Core Modules) */}
        <section id="features" className="mx-auto max-w-[1280px] px-4 py-14 sm:px-6 lg:py-18">
          <div className="mb-10 flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div className="max-w-2xl">
              <p className="font-mono text-xs font-semibold tracking-wider text-[#3457D5] uppercase">
                01 · Platform Capabilities
              </p>
              <h2 className="mt-1.5 font-display text-2xl font-bold tracking-tight text-[#20232C] sm:text-3xl [text-wrap:balance]">
                Eight Connected Modules Built for Commercial Inventory Control
              </h2>
            </div>
            <p className="max-w-md text-xs leading-relaxed text-[#5B635E] sm:text-sm">
              Every quantity adjustment, warehouse receipt, inter-branch dispatch, and RMA return executes inside a governed operational module.
            </p>
          </div>

          {/* Marquee Visual Pair */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {PLATFORM_CAPABILITIES.filter((c) => c.featured).map((cap, idx) => {
              const Icon = cap.icon;
              return (
                <article
                  key={cap.title}
                  className={`sr-card-interactive flex flex-col justify-between overflow-hidden ${
                    idx === 0 ? 'lg:col-span-7' : 'lg:col-span-5'
                  }`}
                >
                  <div className="p-6">
                    <div className="flex items-center gap-2.5">
                      <span
                        className="flex h-8 w-8 items-center justify-center rounded-md"
                        style={{
                          backgroundColor: `${cap.accent}18`,
                          border: `1px solid ${cap.accent}40`,
                          color: cap.accent,
                        }}
                      >
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <span
                        className="font-mono text-xs font-semibold uppercase"
                        style={{ color: cap.accent }}
                      >
                        {cap.kicker}
                      </span>
                    </div>
                    <h3 className="mt-3 font-display text-xl font-bold text-[#20232C]">
                      {cap.title}
                    </h3>
                    <p className="mt-2 text-xs leading-relaxed text-[#5B635E] sm:text-[13px]">
                      {cap.description}
                    </p>
                  </div>
                  {cap.image && (
                    <div className="h-56 w-full border-t border-[#DDDCD2] bg-[#20232C]">
                      <SafeImage
                        src={cap.image}
                        alt={cap.imageAlt || cap.title}
                        fallbackLabel={cap.title}
                      />
                    </div>
                  )}
                </article>
              );
            })}
          </div>

          {/* Remaining 6 Capability Modules */}
          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {PLATFORM_CAPABILITIES.filter((c) => !c.featured).map((cap) => {
              const Icon = cap.icon;
              return (
                <article
                  key={cap.title}
                  className="sr-card-interactive flex flex-col justify-between p-5"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="font-mono text-[11px] font-semibold uppercase"
                        style={{ color: cap.accent }}
                      >
                        {cap.kicker}
                      </span>
                      <span
                        className="flex h-8 w-8 items-center justify-center rounded-md"
                        style={{
                          backgroundColor: `${cap.accent}15`,
                          border: `1px solid ${cap.accent}35`,
                          color: cap.accent,
                        }}
                      >
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                    </div>
                    <h3 className="mt-2.5 font-display text-base font-bold text-[#20232C]">
                      {cap.title}
                    </h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#5B635E]">
                      {cap.description}
                    </p>
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        {/* PART 7 – SECTION B: How StockRoom Works (RECEIVE → STORE → TRANSFER → TRACK) */}
        <section id="operations" className="border-y border-[#DDDCD2] bg-[#FCFBF8]">
          <div className="mx-auto max-w-[1280px] px-4 py-14 sm:px-6 lg:py-16">
            <div className="mb-9 flex flex-col justify-between gap-4 md:flex-row md:items-end">
              <div>
                <p className="font-mono text-xs font-semibold tracking-wider text-[#D96B32] uppercase">
                  02 · How StockRoom Works
                </p>
                <h2 className="mt-1.5 font-display text-2xl font-bold tracking-tight text-[#20232C] sm:text-3xl [text-wrap:balance]">
                  RECEIVE → STORE → TRANSFER → TRACK
                </h2>
              </div>
              <p className="max-w-md text-xs leading-relaxed text-[#5B635E] sm:text-sm">
                A unified four-stage operational pipeline linking dock receiving, bin storage, store transfers, and supervisor-gated audits.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
              {WORKFLOW_STAGES.map((stage, idx) => {
                const Icon = stage.icon;
                return (
                  <div
                    key={stage.step}
                    className="relative flex flex-col justify-between rounded-md border border-[#DDDCD2] bg-[#F5F2EA]/75 p-5 transition-colors hover:bg-[#F5F2EA]"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="font-mono text-xs font-bold tracking-wider uppercase"
                          style={{ color: stage.accent }}
                        >
                          {stage.step} · {stage.verb}
                        </span>
                        <span
                          className="flex h-8 w-8 items-center justify-center rounded-md"
                          style={{
                            backgroundColor: `${stage.accent}18`,
                            color: stage.accent,
                          }}
                        >
                          <Icon className="h-4 w-4" aria-hidden="true" />
                        </span>
                      </div>
                      <h3 className="mt-3 font-display text-base font-bold text-[#20232C]">
                        {stage.title}
                      </h3>
                      <p className="mt-1.5 text-xs leading-relaxed text-[#5B635E]">
                        {stage.detail}
                      </p>
                    </div>
                    {idx < WORKFLOW_STAGES.length - 1 && (
                      <div className="mt-4 hidden items-center gap-1 font-mono text-[11px] font-medium text-[#69716B] lg:flex">
                        <span>Next stage</span>
                        <ArrowRight className="h-3 w-3 text-[#D96B32]" aria-hidden="true" />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="mt-6 grid grid-cols-1 items-stretch overflow-hidden rounded-md border border-[#DDDCD2] bg-[#20232C] text-[#FCFBF8] lg:grid-cols-12">
              <div className="h-56 lg:col-span-5 lg:h-auto">
                <SafeImage
                  src={MEDIA_ASSETS.operations.stockCountAudit}
                  alt="Operator scanning serialized electronics cartons during cycle count verification"
                  fallbackLabel="Cycle Count & Barcode Verification"
                />
              </div>
              <div className="flex flex-col justify-center p-6 lg:col-span-7 lg:p-8">
                <span className="font-mono text-xs font-semibold tracking-wider text-[#36A6A0] uppercase">
                  Immutable Audit Discipline
                </span>
                <h3 className="mt-2 font-display text-xl font-bold text-[#FCFBF8]">
                  Every Movement Logged. Zero Silent Balance Overwrites.
                </h3>
                <p className="mt-2 max-w-2xl text-xs leading-relaxed text-[#C6CBD6] sm:text-[13px]">
                  Physical cycle counts remain unposted until reviewed by an operations supervisor, transfer shortages automatically open discrepancy audit flags, and all ledger events stay permanently traceable by operator and timestamp.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* PART 7 – SECTION C: Multi-Location Control (Hub & Spoke Topology) */}
        <section id="inventory" className="mx-auto max-w-[1280px] px-4 py-14 sm:px-6 lg:py-16">
          <div className="grid grid-cols-1 items-stretch gap-7 lg:grid-cols-12">
            {/* Interactive Hub-and-Spoke Topology Card */}
            <div className="flex flex-col justify-between rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-6 lg:col-span-7">
              <div>
                <p className="font-mono text-xs font-semibold tracking-wider text-[#176B52] uppercase">
                  03 · Multi-Location Control
                </p>
                <h2 className="mt-1.5 font-display text-2xl font-bold tracking-tight text-[#20232C] [text-wrap:balance]">
                  Central Distribution Hub Connected to Every Retail Branch
                </h2>
                <p className="mt-2 text-xs leading-relaxed text-[#5B635E] sm:text-[13px]">
                  Inspect live pool segmentation across the Central Distribution Hub and connected retail store clusters. Select a facility tier below to preview isolated stock pools.
                </p>

                {/* Interactive Hub & Spoke Architectural Diagram */}
                <div className="mt-5 rounded-md border border-[#DDDCD2] bg-[#111827] p-4 text-[#FCFBF8]">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#FCFBF8]/12 pb-3">
                    <span className="font-mono text-[11px] font-semibold text-[#36A6A0] uppercase">
                      Topology Map · Select Tier
                    </span>
                    <span className="font-mono text-[11px] text-[#9DA4B3]">
                      9 Connected Facilities
                    </span>
                  </div>

                  <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                    {NETWORK_CLUSTERS.map((node) => {
                      const active = selectedClusterId === node.id;
                      return (
                        <button
                          key={node.id}
                          type="button"
                          onClick={() => setSelectedClusterId(node.id)}
                          className={`rounded-md border p-3 text-left transition-all ${
                            active
                              ? 'border-[#36A6A0] bg-[#176B52]/30 shadow-sm'
                              : 'border-[#FCFBF8]/12 bg-[#20232C]/80 hover:border-[#FCFBF8]/30'
                          }`}
                        >
                          <p className="font-mono text-[11px] font-semibold text-[#D5A52E]">
                            {node.code}
                          </p>
                          <p className="mt-1 font-display text-xs font-bold text-[#FCFBF8]">
                            {node.label}
                          </p>
                          <p className="mt-0.5 text-[11px] text-[#B8C0CE]">{node.role}</p>
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-3 border-t border-[#FCFBF8]/12 pt-4 sm:grid-cols-5">
                    <div>
                      <p className="text-[11px] text-[#9DA4B3]">Available</p>
                      <p className="mt-0.5 font-mono text-base font-bold tabular-nums text-[#36A6A0]">
                        {selectedCluster.available}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#9DA4B3]">Reserved</p>
                      <p className="mt-0.5 font-mono text-base font-bold tabular-nums text-[#D5A52E]">
                        {selectedCluster.reserved}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#9DA4B3]">In Transit</p>
                      <p className="mt-0.5 font-mono text-base font-bold tabular-nums text-[#7AA2FF]">
                        {selectedCluster.inTransit}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#9DA4B3]">Demo Stock</p>
                      <p className="mt-0.5 font-mono text-base font-bold tabular-nums text-[#A995E8]">
                        {selectedCluster.demo}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#9DA4B3]">Damaged / RMA</p>
                      <p className="mt-0.5 font-mono text-base font-bold tabular-nums text-[#D95355]">
                        {selectedCluster.damaged}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[#DDDCD2] pt-4 text-xs text-[#5B635E]">
                <span>Demo Stock and Faulty RMA hardware remain excluded from saleable stock.</span>
                <Link
                  to="/login"
                  className="inline-flex items-center gap-1 font-semibold text-[#3457D5] hover:underline"
                >
                  <span>Open Network Console</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>

            {/* Retail Branch Showroom Visual */}
            <div className="flex flex-col overflow-hidden rounded-md border border-[#DDDCD2] bg-[#20232C] lg:col-span-5">
              <div className="min-h-[260px] flex-1">
                <SafeImage
                  src={MEDIA_ASSETS.operations.retailShowroom}
                  alt="Modern electronics retail showroom integrated with central warehouse inventory"
                  fallbackLabel="Retail Branch Operations"
                />
              </div>
              <div className="border-t border-[#2E3442] p-5 text-[#FCFBF8]">
                <p className="font-mono text-[11px] font-semibold text-[#D5A52E] uppercase">
                  Role-Scoped Store Operations
                </p>
                <p className="mt-1 text-xs leading-relaxed text-[#C6CBD6]">
                  Store managers verify incoming dispatch manifests, separate showroom Demo Stock, and escalate warranty RMAs without cross-branch interference.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* PART 7 – SECTION D: Product Traceability & Warranty Isolation */}
        <section id="about" className="bg-[#20232C] text-[#FCFBF8]">
          <div className="mx-auto max-w-[1280px] px-4 py-14 sm:px-6 lg:py-16">
            <div className="mb-9 flex flex-col justify-between gap-4 md:flex-row md:items-end">
              <div>
                <p className="font-mono text-xs font-semibold tracking-wider text-[#36A6A0] uppercase">
                  04 · Product Traceability &amp; Warranty Custody
                </p>
                <h2 className="mt-1.5 font-display text-2xl font-bold tracking-tight text-[#FCFBF8] sm:text-3xl [text-wrap:balance]">
                  SKU, IMEI and Serial Enforcement Across Every Hardware Line
                </h2>
              </div>
              <span className="font-mono text-xs text-[#B8C0CE]">
                Duplicates Blocked · Audit Trail Preserved
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {TRACEABILITY_CATEGORIES.map((item) => (
                <article
                  key={item.name}
                  className="overflow-hidden rounded-md border border-[#FCFBF8]/12 bg-[#161922] transition-colors hover:border-[#FCFBF8]/28"
                >
                  <div className="h-44 w-full bg-[#111827]">
                    <SafeImage
                      src={item.image}
                      alt={`${item.name} hardware tracking category`}
                      fallbackLabel={item.name}
                    />
                  </div>
                  <div className="p-4">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-display text-sm font-bold text-[#FCFBF8]">
                        {item.name}
                      </h3>
                      <span
                        className="font-mono text-[11px] font-semibold"
                        style={{
                          color:
                            item.accent === '#3457D5'
                              ? '#8BA6FF'
                              : item.accent === '#176B52'
                                ? '#36A6A0'
                                : item.accent,
                        }}
                      >
                        {item.policy}
                      </span>
                    </div>
                    <div className="mt-3 space-y-1 border-t border-[#FCFBF8]/10 pt-2.5 font-mono text-[11px] text-[#B8C0CE]">
                      <p className="truncate">{item.sampleSku}</p>
                      <p className="truncate text-[#9DA4B3]">{item.sampleSerial}</p>
                    </div>
                  </div>
                </article>
              ))}
            </div>

            <div className="mt-6 grid grid-cols-1 items-stretch overflow-hidden rounded-md border border-[#FCFBF8]/12 bg-[#161922] lg:grid-cols-12">
              <div className="flex flex-col justify-center p-6 lg:col-span-7 lg:p-8">
                <span className="font-mono text-xs font-semibold text-[#E884B3] uppercase">
                  Service Centre &amp; Warranty Quarantine
                </span>
                <h3 className="mt-2 font-display text-xl font-bold text-[#FCFBF8]">
                  Isolate Faulty Serialized Devices Before They Reach Customers
                </h3>
                <p className="mt-2 max-w-2xl text-xs leading-relaxed text-[#C6CBD6] sm:text-[13px]">
                  Any hardware logged for warranty service moves immediately out of normal saleable stock and progresses through Reported, Approved, Sent, Under Repair, Repaired, and Verified Return—preserving complete custody notes at every handoff.
                </p>
              </div>
              <div className="min-h-[220px] lg:col-span-5">
                <SafeImage
                  src={MEDIA_ASSETS.operations.serviceBench}
                  alt="Electronics technician diagnostics and warranty service workbench"
                  fallbackLabel="Service Centre Diagnostics"
                />
              </div>
            </div>
          </div>
        </section>

        {/* PART 7 – SECTION E: Closing Call to Action & Onboarding Inquiry */}
        <section id="cta" className="border-t border-[#DDDCD2] bg-[#FCFBF8]">
          <div className="mx-auto max-w-[1280px] px-4 py-14 sm:px-6 lg:py-16">
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
              <div className="flex flex-col justify-between rounded-lg bg-gradient-to-br from-[#111827] via-[#20232C] to-[#176B52] p-7 text-[#FCFBF8] shadow-lg lg:col-span-7 lg:p-10">
                <div>
                  <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#36A6A0]">
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                    <span>Zenmark Digital · Operations Console</span>
                  </div>
                  <h2 className="mt-3 font-display text-3xl font-extrabold tracking-tight text-[#FCFBF8] sm:text-4xl [text-wrap:balance]">
                    Bring Every Stock Movement Into Focus.
                  </h2>
                  <p className="mt-3 max-w-xl text-sm leading-relaxed text-[#D7DCE6]">
                    Enter the StockRoom console to oversee warehouse receiving, branch transfers, serialized device custody, cycle counts, and audit exports.
                  </p>
                </div>

                <div className="mt-8 flex flex-wrap items-center gap-4">
                  <Link
                    to="/login"
                    className="inline-flex h-11 items-center gap-2 rounded-md bg-[#3457D5] px-6 text-xs font-semibold text-[#FCFBF8] shadow-md transition-colors hover:bg-[#2442B0]"
                  >
                    <span>Enter StockRoom</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                  <span className="font-mono text-xs text-[#C6CBD6]">
                    Phase 1 · Inventory Core v1.0.0
                  </span>
                </div>
              </div>

              <div className="rounded-lg border border-[#DDDCD2] bg-[#F5F2EA]/80 p-6 lg:col-span-5 lg:p-7">
                <h3 className="font-display text-lg font-bold text-[#20232C]">
                  Operations Access Request
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-[#5B635E]">
                  Submit a workstation provisioning or branch role request to your internal StockRoom administrator.
                </p>

                {contactSubmitted ? (
                  <div className="mt-5 rounded-md border border-[#176B52]/35 bg-[#176B52]/10 p-4 text-xs text-[#135944]">
                    <div className="flex items-center gap-2 font-semibold">
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      <span>Request logged for Operations Admin</span>
                    </div>
                    <p className="mt-1">
                      Your provisioning inquiry has been recorded. An administrator will follow up via your corporate email.
                    </p>
                    <button
                      type="button"
                      onClick={() => setContactSubmitted(false)}
                      className="mt-3 font-semibold text-[#176B52] underline"
                    >
                      Submit another inquiry
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleContactSubmit} noValidate className="mt-4 space-y-3.5">
                    {contactError && (
                      <div
                        role="alert"
                        className="rounded-md border border-[#D95355]/45 bg-[#D95355]/10 px-3 py-2 text-xs font-medium text-[#AD2F31]"
                      >
                        {contactError}
                      </div>
                    )}
                    <div>
                      <label
                        htmlFor="landing-contact-email"
                        className="mb-1 block text-xs font-medium text-[#20232C]"
                      >
                        Corporate Email
                      </label>
                      <input
                        id="landing-contact-email"
                        type="email"
                        value={contactEmail}
                        onChange={(e) => {
                          setContactEmail(e.target.value);
                          if (contactError) setContactError(null);
                        }}
                        placeholder="operator@zenmark.example"
                        className="h-10 w-full rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-3 text-xs text-[#20232C] placeholder:text-[#69716B] focus:border-[#3457D5] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="landing-contact-note"
                        className="mb-1 block text-xs font-medium text-[#20232C]"
                      >
                        Branch / Access Note
                      </label>
                      <textarea
                        id="landing-contact-note"
                        rows={2}
                        value={contactNote}
                        onChange={(e) => {
                          setContactNote(e.target.value);
                          if (contactError) setContactError(null);
                        }}
                        placeholder="Specify location code and operational role required..."
                        className="w-full rounded-md border border-[#DDDCD2] bg-[#FCFBF8] p-2.5 text-xs text-[#20232C] placeholder:text-[#69716B] focus:border-[#3457D5] focus:outline-none"
                      />
                    </div>
                    <button
                      type="submit"
                      className="inline-flex h-10 w-full items-center justify-center rounded-md bg-[#20232C] px-5 text-xs font-semibold text-[#FCFBF8] transition-colors hover:bg-[#3457D5]"
                    >
                      Send Operations Request
                    </button>
                  </form>
                )}
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* PART 7 – SECTION F: Quiet Enterprise Footer */}
      <footer className="bg-[#20232C] text-[#C6CBD6]">
        <div className="mx-auto max-w-[1280px] px-4 py-10 text-xs sm:px-6">
          <div className="grid grid-cols-1 gap-8 border-b border-[#FCFBF8]/10 pb-8 md:grid-cols-12">
            <div className="md:col-span-5">
              <div className="inline-flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-md bg-gradient-to-br from-[#3457D5] to-[#176B52] text-[#FCFBF8]">
                  <Boxes className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span className="font-display text-sm font-extrabold tracking-[0.14em] text-[#FCFBF8]">
                  STOCKROOM
                </span>
              </div>
              <p className="mt-2 max-w-sm text-xs leading-relaxed text-[#9DA4B3]">
                Enterprise inventory management platform built for Zenmark Digital. Unified warehouse receiving, transfer governance, and serialized custody.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-6 sm:grid-cols-3 md:col-span-7">
              <div>
                <p className="font-semibold text-[#FCFBF8]">Product Overview</p>
                <ul className="mt-2.5 space-y-2 text-[#9DA4B3]">
                  <li>
                    <a href="#overview" className="hover:text-[#FCFBF8]">
                      Overview
                    </a>
                  </li>
                  <li>
                    <a href="#inventory" className="hover:text-[#FCFBF8]">
                      Multi-Location Control
                    </a>
                  </li>
                  <li>
                    <a href="#operations" className="hover:text-[#FCFBF8]">
                      Workflow Pipeline
                    </a>
                  </li>
                </ul>
              </div>

              <div>
                <p className="font-semibold text-[#FCFBF8]">Capabilities</p>
                <ul className="mt-2.5 space-y-2 text-[#9DA4B3]">
                  <li>
                    <a href="#features" className="hover:text-[#FCFBF8]">
                      Platform Modules
                    </a>
                  </li>
                  <li>
                    <a href="#about" className="hover:text-[#FCFBF8]">
                      Product Traceability
                    </a>
                  </li>
                  <li>
                    <Link to="/login" className="text-[#36A6A0] hover:underline">
                      Operator Sign In
                    </Link>
                  </li>
                </ul>
              </div>

              <div>
                <p className="font-semibold text-[#FCFBF8]">Governance</p>
                <ul className="mt-2.5 space-y-2 text-[#9DA4B3]">
                  <li>
                    <a href="#cta" className="hover:text-[#FCFBF8]">
                      Contact Operations Desk
                    </a>
                  </li>
                  <li>
                    <button
                      type="button"
                      onClick={() => setLegalDialog('PRIVACY')}
                      className="text-left hover:text-[#FCFBF8]"
                    >
                      Privacy Policy
                    </button>
                  </li>
                  <li>
                    <button
                      type="button"
                      onClick={() => setLegalDialog('TERMS')}
                      className="text-left hover:text-[#FCFBF8]"
                    >
                      Terms of Use
                    </button>
                  </li>
                </ul>
              </div>
            </div>
          </div>

          <div className="flex flex-col justify-between gap-2 pt-6 text-[11px] text-[#9DA4B3] sm:flex-row sm:items-center">
            <p>© 2026 Zenmark Digital · StockRoom Inventory Management System.</p>
            <p className="font-mono">Phase 1 – Inventory Core · v1.0.0</p>
          </div>
        </div>
      </footer>

      {/* Placeholder Legal / Governance Dialog */}
      <Modal
        open={Boolean(legalDialog)}
        onClose={() => setLegalDialog(null)}
        title={legalDialog === 'PRIVACY' ? 'Privacy Notice (Placeholder)' : 'Terms of Use (Placeholder)'}
        subtitle="StockRoom Internal Operations Policy"
        size="md"
      >
        <div className="space-y-3 text-xs leading-relaxed text-[#5B635E]">
          {legalDialog === 'PRIVACY' ? (
            <p>
              This is a placeholder privacy notice for StockRoom internal enterprise operations at Zenmark Digital. Official data retention, encryption, and employee access policies are governed by Zenmark Digital corporate IT standards.
            </p>
          ) : (
            <p>
              This is a placeholder terms-of-use summary for authorized StockRoom operators. Access is restricted to verified warehouse, retail store, inventory audit, and warranty service personnel.
            </p>
          )}
          <div className="flex justify-end pt-2">
            <button
              type="button"
              onClick={() => setLegalDialog(null)}
              className="rounded-md bg-[#20232C] px-4 py-2 text-xs font-semibold text-[#FCFBF8]"
            >
              Close
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
