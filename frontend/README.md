# StockRoom — Enterprise Inventory Management System
Developed for **Zenmark Digital**

StockRoom is a professional, high-performance enterprise inventory management and warehouse operations platform designed to track products, monitor warehouse stock, manage inter-branch transfers, verify dock receiving, enforce serialized IMEI/serial custody, and oversee every stock movement from a centralized workspace.

---

## ✨ Key Features & Highlights

- **Cinematic Landing Page**: Inspired by PlacePilot and IncidentPilot, featuring professional navigation, a slim announcement bar, a cinematic warehouse video/image hero, and a live-style dashboard preview card.
- **Enterprise Split-Screen Login**: Inspired by FactoryPulse, featuring realistic warehouse photography, dark charcoal/emerald overlays, and robust role-verified authentication.
- **Three Distinct Role-Based Dashboards**:
  1. **Administrator Dashboard (`/admin/dashboard`)**: Deep Plum theme (`#49324F`), executive controls, company-wide KPI cards, analytics, multi-location comparison, and approval gates.
  2. **Store / Warehouse Manager Dashboard (`/manager/dashboard`)**: Deep Forest Green theme (`#234D3A`), branch operations, incoming/outgoing transfers, receiving tasks, and discrepancy audits.
  3. **Inventory Staff / Operator Dashboard (`/staff/dashboard`)**: Midnight Navy theme (`#18233D`), daily task queues, quick product search, receiving execution, and cycle counts.
- **Immutable Ledger & Traceability**: Strict SKU, batch, serial number, and IMEI custody enforcement from dock receipt to service centre RMA quarantine.
- **Dedicated Frontend Setup**: Organised inside `frontend/` with React 18, TypeScript, Vite, Tailwind CSS, React Router v7, TanStack Query v5, React Hook Form, Zod, and Recharts.

---

## 📂 Project Structure

```
Stock-Room-main/
├── frontend/                  # Dedicated React 18 + TypeScript frontend app
│   ├── src/
│   │   ├── components/        # Common, layout, forms, tables
│   │   ├── pages/             # Auth, admin, manager, staff, landing
│   │   ├── services/          # API clients & auth services
│   │   ├── hooks/             # Custom inventory & state hooks
│   │   ├── context/           # AppContext state provider
│   │   ├── routes/            # Role-protected routing
│   │   ├── types/             # TypeScript data models
│   │   └── data/              # Sample inventory data
│   ├── package.json
│   ├── tsconfig.json
│   └── vite.config.ts
├── public/                    # Cinematic warehouse media assets & videos
├── src/                       # Integrated root application source
├── package.json
├── tsconfig.json
└── README.md
```

---

## 🚀 Getting Started & Running the Application

1. **Install Dependencies**:
   ```bash
   npm install
   ```

2. **Run the Development Server**:
   ```bash
   npm run dev
   ```
   *The application will launch on port `3000` (e.g. `http://localhost:3000`).*

3. **Build for Production**:
   ```bash
   npm run build
   ```

---

## 👥 Ownership
Developed by **Vedant Dalvi** for Zenmark Digital.
