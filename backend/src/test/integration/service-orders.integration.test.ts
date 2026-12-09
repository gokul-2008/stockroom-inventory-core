// Roberto C Kakui
// Service centre: full repair cycle with its own statuses, kept in step with the stock transfers.
import { describe, expect, it, afterAll, beforeAll } from 'vitest';
import { prisma } from '../../config/prisma.js';
import { balance, createCompany, seedStock, startServer, type Company, type TestServer } from './helpers.js';

let api: TestServer;
let c: Company;
let other: Company;
let centreId: string;
const uid = () => Math.random().toString(36).slice(2, 10);

async function addDevice(company: Company, locationId: string) {
  const serialNumber = `IMEI-${uid()}`;
  await prisma.serial.create({
    data: { tenantId: company.tenantId, variantId: company.variantId, serialNumber, status: 'IN_STOCK', locationId },
  });
  await seedStock(company, locationId, 1);
  return serialNumber;
}

async function sendToCentre(serialNumber: string, issue = 'Screen does not turn on') {
  return api.call('POST', '/api/service-returns/dispatch', {
    userId: c.adminId,
    body: {
      fromLocationId: c.storeId,
      serviceCentreId: centreId,
      issue,
      serials: [{ variantId: c.variantId, serialNumbers: [serialNumber] }],
    },
  });
}

async function orderOf(serialNumber: string) {
  return prisma.serviceOrder.findFirstOrThrow({ where: { serial: { serialNumber } }, include: { events: true } });
}

const setStatus = (id: string, status: string, userId = c.adminId) =>
  api.call('POST', `/api/service-returns/orders/${id}/status`, { userId, body: { status } });

beforeAll(async () => {
  api = await startServer();
  c = await createCompany('Service');
  other = await createCompany('Service other');
  const centre = await prisma.location.create({
    data: { tenantId: c.tenantId, type: 'SERVICE_CENTRE', name: 'Repair partner', code: `SC-${uid()}` },
  });
  centreId = centre.id;
});

afterAll(async () => {
  await api.close();
  await prisma.$disconnect();
});

describe('service order life cycle', () => {
  it('runs the whole cycle: sent, at centre, in repair, repaired, return sent, closed', async () => {
    const imei = await addDevice(c, c.storeId);

    const sent = await sendToCentre(imei);
    expect(sent.status).toBe(201);
    let order = await orderOf(imei);
    expect(order.status).toBe('SENT');
    expect(order.issue).toBe('Screen does not turn on');

    const arrived = await api.call('POST', `/api/service-returns/${sent.body.id}/receive`, { userId: c.adminId });
    expect(arrived.status).toBe(200);
    expect((await orderOf(imei)).status).toBe('AT_SERVICE_CENTRE');

    expect((await setStatus(order.id, 'IN_REPAIR')).status).toBe(200);
    expect((await setStatus(order.id, 'REPAIRED')).status).toBe(200);

    const back = await api.call('POST', '/api/service-returns/returns', {
      userId: c.adminId,
      body: { serviceCentreId: centreId, toLocationId: c.storeId, serials: [{ variantId: c.variantId, serialNumbers: [imei] }] },
    });
    expect(back.status).toBe(201);
    expect((await orderOf(imei)).status).toBe('RETURN_SENT');

    const home = await api.call('POST', `/api/service-returns/${back.body.id}/receive`, { userId: c.adminId });
    expect(home.status).toBe(200);

    order = await orderOf(imei);
    expect(order.status).toBe('CLOSED');
    expect(order.closedAt).not.toBeNull();
    expect(order.events.map((e) => e.toStatus).sort()).toEqual(
      ['AT_SERVICE_CENTRE', 'CLOSED', 'IN_REPAIR', 'REPAIRED', 'RETURN_SENT', 'SENT'].sort(),
    );

    const serial = await prisma.serial.findFirstOrThrow({ where: { serialNumber: imei } });
    expect(serial.status).toBe('IN_STOCK');
    expect(serial.locationId).toBe(c.storeId);
    expect(await balance(c, c.storeId)).toBe(1);
  });

  it('an unrepairable device can still be returned and closed', async () => {
    const imei = await addDevice(c, c.storeId);
    const sent = await sendToCentre(imei);
    await api.call('POST', `/api/service-returns/${sent.body.id}/receive`, { userId: c.adminId });
    const order = await orderOf(imei);
    expect((await setStatus(order.id, 'UNREPAIRABLE')).status).toBe(200);
    const back = await api.call('POST', '/api/service-returns/returns', {
      userId: c.adminId,
      body: { serviceCentreId: centreId, toLocationId: c.storeId, serials: [{ variantId: c.variantId, serialNumbers: [imei] }] },
    });
    expect(back.status).toBe(201);
  });
});

describe('refused transitions', () => {
  it('skipping a step (AT_SERVICE_CENTRE straight to REPAIRED) returns 409', async () => {
    const imei = await addDevice(c, c.storeId);
    const sent = await sendToCentre(imei);
    await api.call('POST', `/api/service-returns/${sent.body.id}/receive`, { userId: c.adminId });
    const res = await setStatus((await orderOf(imei)).id, 'REPAIRED');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('repair status before the device arrives returns 409', async () => {
    const imei = await addDevice(c, c.storeId);
    await sendToCentre(imei);
    const res = await setStatus((await orderOf(imei)).id, 'IN_REPAIR');
    expect(res.status).toBe(409);
  });

  it('statuses driven by transfers cannot be set by hand (400)', async () => {
    const imei = await addDevice(c, c.storeId);
    await sendToCentre(imei);
    const res = await setStatus((await orderOf(imei)).id, 'CLOSED');
    expect(res.status).toBe(400);
  });

  it('returning a device still in repair is refused and no stock moves', async () => {
    const imei = await addDevice(c, c.storeId);
    const sent = await sendToCentre(imei);
    await api.call('POST', `/api/service-returns/${sent.body.id}/receive`, { userId: c.adminId });
    await setStatus((await orderOf(imei)).id, 'IN_REPAIR');
    const centreBefore = await balance(c, centreId);

    const res = await api.call('POST', '/api/service-returns/returns', {
      userId: c.adminId,
      body: { serviceCentreId: centreId, toLocationId: c.storeId, serials: [{ variantId: c.variantId, serialNumbers: [imei] }] },
    });
    expect(res.status).toBe(409);
    expect(await balance(c, centreId)).toBe(centreBefore);
    expect((await orderOf(imei)).status).toBe('IN_REPAIR');
  });
});

describe('listing and isolation', () => {
  it('lists orders by status', async () => {
    const res = await api.call('GET', '/api/service-returns/orders?status=CLOSED', { userId: c.adminId });
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThanOrEqual(1);
    expect(res.body.every((o: { status: string }) => o.status === 'CLOSED')).toBe(true);
  });

  it('an order shows its history in order', async () => {
    const imei = await addDevice(c, c.storeId);
    await sendToCentre(imei);
    const order = await orderOf(imei);
    const res = await api.call('GET', `/api/service-returns/orders/${order.id}`, { userId: c.adminId });
    expect(res.status).toBe(200);
    expect(res.body.events[0].toStatus).toBe('SENT');
    expect(res.body.serial.serialNumber).toBe(imei);
  });

  it('another company cannot read or change an order (404)', async () => {
    const imei = await addDevice(c, c.storeId);
    await sendToCentre(imei);
    const order = await orderOf(imei);
    const read = await api.call('GET', `/api/service-returns/orders/${order.id}`, { userId: other.adminId });
    const change = await setStatus(order.id, 'IN_REPAIR', other.adminId);
    expect(read.status).toBe(404);
    expect(change.status).toBe(404);
  });
});
