import type { VirtualFile } from './types';
import { byteSize, detectCategory, detectLanguage, getExt, isBarrelFile, normalizePath } from './utils';

function mkFile(path: string, content: string): VirtualFile {
  const norm = normalizePath(path);
  return {
    path: norm,
    content,
    sizeBytes: byteSize(content),
    lines: content.split('\n').length,
    ext: getExt(norm),
    language: detectLanguage(norm),
    category: detectCategory(norm, content),
    isBarrel: isBarrelFile(norm, content),
  };
}

export interface SampleRepoPreset {
  id: string;
  name: string;
  subtitle: string;
  tag: string;
  highlights: string[];
  files: () => VirtualFile[];
}

export interface SampleFilePreset {
  id: string;
  fileName: string;
  subtitle: string;
  tag: string;
  highlights: string[];
  content: () => string;
}

export const SAMPLE_REPOS: SampleRepoPreset[] = [
  {
    id: 'ecommerce-legacy',
    name: 'Legacy E-Commerce App',
    subtitle: '28 files · deep nesting, 3 barrel files, circular deps & god service',
    tag: 'Repository · TS/React',
    highlights: ['6-level nesting', 'Tarjan cycle', 'Barrel bloat', '280+ line god file'],
    files: () => {
      const godOrderEngine = [
        `import { getUserById } from '../../../services/users/internal/userService';`,
        `import { formatMoney } from '../../../../shared/common/utils/helpers/money';`,
        `import { sendReceipt } from '../../notifications/email/receiptMailer';`,
        `import { validateCoupon } from './couponValidator';`,
        `import { reserveStock } from '../../inventory/stock/warehouseStock';`,
        `import { chargeCard } from '../../../integrations/payments/stripe/charge';`,
        `import { logAudit } from '../../../../shared/common/logging/auditLogger';`,
        ``,
        `export interface OrderInput { userId: string; items: { sku: string; qty: number; price: number }[]; coupon?: string; }`,
        ``,
        ...Array.from({ length: 6 }, (_, i) => [
          `export function processOrderStage${i + 1}(input: OrderInput) {`,
          `  const subtotal = input.items.reduce((acc, it) => acc + it.price * it.qty, 0);`,
          `  if (subtotal <= 0) {`,
          `    if (input.coupon) {`,
          `      return validateCoupon(input.coupon, subtotal);`,
          `    }`,
          `    return { ok: false, error: 'EMPTY_CART' };`,
          `  }`,
          `  const tax = subtotal > 500 ? subtotal * 0.12 : subtotal * 0.08;`,
          `  const discount = input.coupon ? (input.coupon.startsWith('VIP') ? 25 : 10) : 0;`,
          `  const total = Math.max(0, subtotal + tax - discount);`,
          `  const user = getUserById(input.userId);`,
          `  if (!user) return { ok: false, error: 'MISSING_USER' };`,
          `  const stock = reserveStock(input.items);`,
          `  if (!stock.ok) return stock;`,
          `  const payment = chargeCard(user.id, total);`,
          `  if (payment.status === 'failed') {`,
          `    logAudit('payment_failed', user.id, total);`,
          `    return { ok: false, error: 'CARD_DECLINED' };`,
          `  }`,
          `  sendReceipt(user.email, formatMoney(total));`,
          `  return { ok: true, stage: ${i + 1}, total, receipt: formatMoney(total) };`,
          `}`,
          ``,
        ]).flat(),
        `export function runFullCheckout(input: OrderInput) {`,
        `  return processOrderStage1(input);`,
        `}`,
        `export function reconcileOrder(id: string) {`,
        `  logAudit('reconcile', id, 0);`,
        `  return { id, status: 'reconciled' };`,
        `}`,
        ...Array.from({ length: 120 }, (_, i) => `// Legacy migration rule #${i + 1}: retain compatibility for v1 order schema`).slice(0, 110),
      ].join('\n');

      return [
        mkFile('package.json', JSON.stringify({ name: 'legacy-ecommerce', version: '2.4.0', dependencies: { react: '^19.0.0' } }, null, 2)),
        mkFile('tsconfig.json', JSON.stringify({ compilerOptions: { target: 'ES2022', strict: true } }, null, 2)),
        mkFile('README.md', '# Legacy E-Commerce App\n\nNeeds structural optimization to reduce parse latency and break cycles.\n'),
        mkFile('src/main.ts', `import { bootstrapApp } from './app/bootstrap/entry/mainApp';\nbootstrapApp();\n`),
        mkFile('src/app/bootstrap/entry/mainApp.ts', `import { OrderCheckoutPage } from '../../../modules/commerce/checkout/pages/OrderCheckoutPage';\nimport { CartProvider } from '../../../modules/commerce/cart/state/CartProvider';\nexport function bootstrapApp() { return { OrderCheckoutPage, CartProvider }; }\n`),
        // Barrel files causing eager subtree parse bloat
        mkFile('src/shared/common/utils/index.ts', `export * from './helpers/money';\nexport * from './helpers/dateFmt';\nexport * from './helpers/stringUtil';\nexport * from './helpers/stringUtils';\n`),
        mkFile('src/modules/commerce/index.ts', `export * from './checkout/pages/OrderCheckoutPage';\nexport * from './cart/state/CartProvider';\nexport * from './orders/core/orderEngine';\n`),
        mkFile('src/services/index.ts', `export * from './users/internal/userService';\nexport * from './auth/tokens/authService';\n`),
        // God file + deep checkout cluster
        mkFile('src/modules/commerce/orders/core/orderEngine.ts', godOrderEngine),
        mkFile('src/modules/commerce/orders/core/couponValidator.ts', `import { formatMoney } from '../../../../shared/common/utils';\nexport function validateCoupon(code: string, amt: number) { return { valid: code.length > 2, display: formatMoney(amt) }; }\n`),
        mkFile('src/modules/commerce/checkout/pages/OrderCheckoutPage.ts', `import { runFullCheckout } from '../../orders/core/orderEngine';\nimport { useCart } from '../../cart/state/CartProvider';\nexport function OrderCheckoutPage() { return { runFullCheckout, useCart }; }\n`),
        mkFile('src/modules/commerce/cart/state/CartProvider.ts', `import { formatMoney } from '../../../../shared/common/utils/helpers/money';\nimport { getUserById } from '../../../../services/users/internal/userService';\nexport function CartProvider() { return { getUserById, formatMoney }; }\nexport function useCart() { return []; }\n`),
        mkFile('src/modules/commerce/inventory/stock/warehouseStock.ts', `import { logAudit } from '../../../../shared/common/logging/auditLogger';\nexport function reserveStock(items: unknown[]) { logAudit('reserve', 'wh', items.length); return { ok: true }; }\n`),
        mkFile('src/modules/commerce/notifications/email/receiptMailer.ts', `import { formatDate } from '../../../../shared/common/utils/helpers/dateFmt';\nexport function sendReceipt(email: string, amount: string) { return { email, amount, at: formatDate() }; }\n`),
        // Circular dependency cycle: authService <-> userService <-> sessionStore
        mkFile('src/services/auth/tokens/authService.ts', `import { getUserById } from '../../users/internal/userService';\nimport { getSession } from '../sessions/sessionStore';\nexport function verifyAuth(token: string) { return getUserById(getSession(token).userId); }\n`),
        mkFile('src/services/users/internal/userService.ts', `import { verifyAuth } from '../../auth/tokens/authService';\nimport { logAudit } from '../../../shared/common/logging/auditLogger';\nexport function getUserById(id: string) { logAudit('get_user', id, 1); return { id, email: 'a@b.co', verifyAuth }; }\n`),
        mkFile('src/services/auth/sessions/sessionStore.ts', `import { getUserById } from '../../users/internal/userService';\nexport function getSession(token: string) { return { userId: token, user: getUserById }; }\n`),
        // Integrations
        mkFile('src/integrations/payments/stripe/charge.ts', `import { logAudit } from '../../../shared/common/logging/auditLogger';\nexport function chargeCard(userId: string, amount: number) { logAudit('charge', userId, amount); return { status: 'ok' }; }\n`),
        // Shared utilities + near duplicate!
        mkFile('src/shared/common/utils/helpers/money.ts', `export function formatMoney(n: number) { return '$' + n.toFixed(2); }\n`),
        mkFile('src/shared/common/utils/helpers/dateFmt.ts', `export function formatDate() { return new Date().toISOString(); }\n`),
        mkFile('src/shared/common/utils/helpers/stringUtil.ts', `export function trimText(s: string) { return s.trim(); }\n`),
        mkFile('src/shared/common/utils/helpers/stringUtils.ts', `export function trimSafe(s: string) { return (s || '').trim(); }\n`),
        mkFile('src/shared/common/logging/auditLogger.ts', `export function logAudit(evt: string, id: string, val: number) { return { evt, id, val }; }\n`),
        // Orphan dead files
        mkFile('src/legacy/oldPromoBanner.ts', `export const OLD_BANNER = 'Summer 2021 Sale';\n`),
        mkFile('src/legacy/unusedAnalyticsHook.ts', `export function trackLegacyEvent() { return null; }\n`),
        // Tests & styles
        mkFile('src/modules/commerce/orders/__tests__/orderEngine.test.ts', `import { runFullCheckout } from '../core/orderEngine';\nexport const testOrder = () => runFullCheckout({ userId: '1', items: [] });\n`),
        mkFile('src/styles/theme/global/main.css', `:root { --bg: #090b10; }\n`),
        mkFile('src/data/fixtures/regions.json', JSON.stringify([{ code: 'US', tax: 0.08 }, { code: 'EU', tax: 0.19 }])),
      ];
    },
  },
  {
    id: 'analytics-api-py',
    name: 'Python Analytics API',
    subtitle: '18 files · deep package nesting, circular model imports & scattered ML utils',
    tag: 'Repository · Python',
    highlights: ['Python imports', 'Cycle detected', 'Unclustered utils', 'Flat-index ready'],
    files: () => [
      mkFile('pyproject.toml', `[project]\nname = "analytics-api"\nversion = "1.2.0"\n`),
      mkFile('README.md', '# Analytics API\nFastAPI + Python pipeline for metric ingestion and forecasting.\n'),
      mkFile('src/app/main.py', `from .api.v1.routes.metrics_route import register_metrics\nfrom .api.v1.routes.report_route import register_reports\ndef start():\n    register_metrics()\n    register_reports()\n`),
      mkFile('src/app/__init__.py', `from .api.v1.routes.metrics_route import register_metrics\nfrom .services.pipeline.ingest_service import ingest_batch\n`),
      mkFile('src/app/api/v1/routes/metrics_route.py', `from ....services.pipeline.ingest_service import ingest_batch\nfrom ....core.config.settings import SETTINGS\ndef register_metrics():\n    return ingest_batch([], SETTINGS)\n`),
      mkFile('src/app/api/v1/routes/report_route.py', `from ....services.reporting.summary_builder import build_summary\nfrom ....services.auth.guard import require_role\ndef register_reports():\n    require_role('admin')\n    return build_summary([])\n`),
      mkFile('src/app/services/pipeline/ingest_service.py', `from ...core.db.repository import save_events\nfrom ...domain.models.event_model import normalize_event\ndef ingest_batch(rows, cfg):\n    return save_events([normalize_event(r) for r in rows])\n`),
      mkFile('src/app/services/pipeline/transform_service.py', `from ...domain.models.event_model import normalize_event\ndef transform(rows):\n    return [normalize_event(r) for r in rows]\n`),
      mkFile('src/app/services/reporting/summary_builder.py', `from ...core.db.repository import fetch_events\nfrom ...domain.models.report_model import ReportCard\ndef build_summary(filters):\n    return ReportCard(len(fetch_events(filters)))\n`),
      mkFile('src/app/services/auth/guard.py', `from ...core.config.settings import SETTINGS\ndef require_role(role):\n    return role in SETTINGS\n`),
      // Circular dependency between event_model and report_model
      mkFile('src/app/domain/models/event_model.py', `from .report_model import tag_event\ndef normalize_event(raw):\n    return tag_event(dict(raw))\n`),
      mkFile('src/app/domain/models/report_model.py', `from .event_model import normalize_event\nclass ReportCard:\n    def __init__(self, count):\n        self.count = count\ndef tag_event(ev):\n    return ev\n`),
      mkFile('src/app/core/db/repository.py', `from ..config.settings import SETTINGS\ndef save_events(events):\n    return len(events)\ndef fetch_events(filters):\n    return []\n`),
      mkFile('src/app/core/config/settings.py', `SETTINGS = {'env': 'prod', 'batch_size': 500}\n`),
      mkFile('src/app/utils/legacy_csv_helper.py', `def old_csv_dump(x):\n    return str(x)\n`),
      mkFile('src/app/utils/math_helper.py', `def mean(xs):\n    return sum(xs) / max(1, len(xs))\n`),
      mkFile('src/app/utils/math_helpers.py', `def avg(xs):\n    return sum(xs) / max(1, len(xs))\n`),
      mkFile('tests/test_ingest.py', `from src.app.services.pipeline.ingest_service import ingest_batch\ndef test_empty():\n    assert ingest_batch([], {}) == 0\n`),
    ],
  },
];

export const SAMPLE_FILES: SampleFilePreset[] = [
  {
    id: 'users-json-bloated',
    fileName: 'users-directory.json',
    subtitle: '240 user records · repeated keys, nested addresses & low-cardinality enums',
    tag: 'Single File · JSON',
    highlights: ['~82% key repeat', 'O(n) linear scan', 'SoA + 3NF ready', 'Live JS bench'],
    content: () => {
      const roles = ['engineer', 'designer', 'product', 'analyst', 'admin'];
      const plans = ['free', 'pro', 'enterprise'];
      const regions = ['us-east', 'us-west', 'eu-central', 'ap-south'];
      const statuses = ['active', 'active', 'active', 'invited', 'suspended'];
      const names = ['Aarav', 'Maya', 'Liam', 'Sophia', 'Noah', 'Zara', 'Ethan', 'Priya', 'Lucas', 'Chloe'];
      const surnames = ['Patel', 'Kim', 'Garcia', 'Singh', 'Miller', 'Chen', 'Brown', 'Sharma', 'Lopez', 'Davis'];
      const rows = Array.from({ length: 240 }, (_, i) => ({
        userId: `usr_${String(i + 1001)}`,
        fullName: `${names[i % names.length]} ${surnames[(i * 3) % surnames.length]}`,
        emailAddress: `user${i + 1001}@structura-demo.dev`,
        departmentRole: roles[i % roles.length],
        subscriptionPlan: plans[i % plans.length],
        cloudRegion: regions[i % regions.length],
        accountStatus: statuses[i % statuses.length],
        monthlyCreditsUsed: (i * 37) % 1000,
        lastActiveTimestamp: `2026-12-${String((i % 20) + 1).padStart(2, '0')}T10:30:00Z`,
        metadata: {
          themePreference: i % 2 === 0 ? 'dark' : 'light',
          locale: i % 3 === 0 ? 'en-US' : 'en-GB',
        },
      }));
      return JSON.stringify(rows, null, 2);
    },
  },
  {
    id: 'inventory-csv',
    fileName: 'warehouse-inventory.csv',
    subtitle: '200 SKU rows · repeated categories, suppliers & warehouses',
    tag: 'Single File · CSV',
    highlights: ['Repeated strings', 'Dictionary pool', 'B-Tree chunks', 'Instant O(1) ID'],
    content: () => {
      const cats = ['Electronics', 'Peripherals', 'Storage', 'Networking', 'Displays'];
      const hubs = ['BOM-01', 'DEL-02', 'BLR-01', 'HYD-03'];
      const suppliers = ['VoltCore Labs', 'NexGen Parts', 'Orbit Hardware', 'CoreSilicon'];
      const statuses = ['IN_STOCK', 'LOW_STOCK', 'BACKORDERED'];
      const lines = ['sku,productName,category,warehouseHub,supplier,status,unitPrice,quantityOnHand'];
      for (let i = 0; i < 200; i++) {
        lines.push(
          `SKU-${String(i + 100).padStart(4, '0')},Module Unit ${i + 1},${cats[i % cats.length]},${hubs[i % hubs.length]},${suppliers[i % suppliers.length]},${statuses[i % statuses.length]},${(19 + (i * 13) % 450).toFixed(2)},${(i * 17) % 240}`,
        );
      }
      return lines.join('\n');
    },
  },
  {
    id: 'monolith-service-ts',
    fileName: 'orderProcessor.ts',
    subtitle: 'Single TypeScript file · linear .find() scans, switch chain & repeated literals',
    tag: 'Single File · TS Code',
    highlights: ['O(n) .find() scans', 'Long switch chain', 'Repeated literals', 'Modular split'],
    content: () => `export interface OrderItem {
  id: string;
  sku: string;
  qty: number;
  price: number;
  tier: string;
}

export interface CustomerRecord {
  id: string;
  name: string;
  region: string;
  vip: boolean;
}

export function resolveTaxRate(region: string): number {
  switch (region) {
    case 'us-east':
      return 0.0825;
    case 'us-west':
      return 0.095;
    case 'eu-central':
      return 0.19;
    case 'ap-south':
      return 0.18;
    case 'uk-lon':
      return 0.2;
    case 'jp-tyo':
      return 0.1;
    default:
      return 0.05;
  }
}

export function enrichOrders(orders: OrderItem[], customers: CustomerRecord[], catalog: { sku: string; weight: number }[]) {
  const results = [];
  for (const order of orders) {
    const customer = customers.find((c) => c.id === order.id);
    const product = catalog.find((p) => p.sku === order.sku);
    const hasBlockedSku = ['BLOCKED_ITEM', 'RECALLED_SKU', 'INTERNAL_ONLY'].includes(order.sku);
    if (hasBlockedSku) {
      results.push({ id: order.id, status: 'rejected-order', reason: 'blocked-sku-policy' });
      continue;
    }
    if (!customer) {
      results.push({ id: order.id, status: 'rejected-order', reason: 'missing-customer-record' });
      continue;
    }
    const taxRate = resolveTaxRate(customer.region);
    const subtotal = order.price * order.qty;
    const discount = customer.vip ? subtotal * 0.12 : subtotal > 500 ? subtotal * 0.05 : 0;
    const weight = product ? product.weight * order.qty : 0;
    const shipping = weight > 20 ? 29.99 : weight > 5 ? 14.99 : 6.99;
    const total = subtotal - discount + subtotal * taxRate + shipping;
    results.push({
      id: order.id,
      status: 'approved-order',
      auditChannel: 'order-telemetry-stream',
      total: Number(total.toFixed(2)),
    });
  }
  return results;
}

export function summarizeRejected(entries: { status: string; reason?: string }[]) {
  const rejected = entries.filter((e) => e.status === 'rejected-order');
  const blocked = entries.find((e) => e.reason === 'blocked-sku-policy');
  const approvedCount = entries.filter((e) => e.status === 'approved-order').length;
  return {
    stream: 'order-telemetry-stream',
    rejectedCount: rejected.length,
    approvedCount,
    hasBlocked: Boolean(blocked),
  };
}

export function formatAuditPacket(id: string, total: number) {
  return {
    id,
    total,
    stream: 'order-telemetry-stream',
    status: 'approved-order',
    fallbackStatus: 'rejected-order',
    timestamp: new Date().toISOString(),
  };
}
`,
  },
];
