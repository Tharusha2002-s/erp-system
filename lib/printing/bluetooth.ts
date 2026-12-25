import { isNativeApp } from "@/lib/native/platform";

/**
 * Sends a print job to a Bluetooth LE thermal printer.
 *   - Browser: Web Bluetooth (Chrome / Edge on Android, Windows, macOS, ChromeOS).
 *   - Android app: the native Bluetooth LE plugin (WebViews have no Web Bluetooth).
 * Either way the owner picks the printer in a system / browser list; nothing
 * scans silently. Classic-Bluetooth-only printers aren't reachable this way:
 * use "Share image" with the printer's app, or print through the system driver.
 */

// The GATT services cheap ESC/POS printers commonly expose.
const PRINTER_SERVICES = [
  "000018f0-0000-1000-8000-00805f9b34fb",
  "0000ff00-0000-1000-8000-00805f9b34fb",
  "0000ffe0-0000-1000-8000-00805f9b34fb",
  "0000fee7-0000-1000-8000-00805f9b34fb",
  "49535343-fe7d-4ae5-8fa9-9fafd205e455",
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
];

// The print (data-in) characteristic of those services. Many modules also expose
// other writable characteristics (settings, notifications); writing the receipt
// there "succeeds" but nothing prints.
const PRINT_CHARACTERISTICS = [
  "49535343-8841-43f4-a8d4-ecbe34729bb3", // ISSC / Microchip transparent UART (HPRT and others)
  "0000ff02-0000-1000-8000-00805f9b34fb",
  "0000ffe1-0000-1000-8000-00805f9b34fb",
  "00002af1-0000-1000-8000-00805f9b34fb",
  "bef8d6c9-9c21-4c9e-b632-bd58c1009f9f",
];
// Standard services (generic access / attribute, device information, battery) never take print data.
const STANDARD_SERVICE = /^0000(1800|1801|180a|180f)-/;

const NO_CHANNEL = "This device has no writable print channel. Is it an ESC/POS Bluetooth (BLE) printer?";

export type GattCharacteristicInfo = { uuid?: string; write: boolean; writeWithoutResponse: boolean; notify?: boolean };
export type GattServiceInfo = { uuid?: string; characteristics: GattCharacteristicInfo[] };

/**
 * Chooses where to send the print data: a known print characteristic first,
 * then a writable characteristic of a known printer service, preferring
 * write-only ones (no notify) and "write without response". Returns indexes, or null.
 */
export function pickPrintCharacteristic(services: GattServiceInfo[]): { service: number; characteristic: number } | null {
  const lc = (uuid?: string) => (uuid ?? "").toLowerCase();
  let best: { service: number; characteristic: number; score: number } | null = null;
  services.forEach((service, si) => {
    if (STANDARD_SERVICE.test(lc(service.uuid))) return;
    service.characteristics.forEach((c, ci) => {
      if (!c.write && !c.writeWithoutResponse) return;
      const score = (PRINT_CHARACTERISTICS.includes(lc(c.uuid)) ? 100 : 0) + (PRINTER_SERVICES.includes(lc(service.uuid)) ? 10 : 0) + (c.notify ? 0 : 5) + (c.writeWithoutResponse ? 1 : 0);
      if (!best || score > best.score) best = { service: si, characteristic: ci, score };
    });
  });
  const found = best as { service: number; characteristic: number; score: number } | null;
  return found ? { service: found.service, characteristic: found.characteristic } : null;
}

/**
 * Paper width of well-known portable printers, from the Bluetooth name
 * (e.g. "HM-A200U-2A47" = HPRT HM-A200U, 58 mm). Null when unknown.
 */
export function paperForPrinter(name: string | null | undefined): 58 | 80 | null {
  const n = (name ?? "").toUpperCase();
  if (/HM-?A200|MA200|HM-?E200|MPT-?2|MPT-?II|MTP-?II|MTP-?2|PT-?210|RPP0?2|GOOJPRT|\b58(MM)?\b|-58\b/.test(n)) return 58;
  if (/HM-?A300|HM-?E300|MPT-?3|MTP-?III|RPP300|\b80(MM)?\b|-80\b/.test(n)) return 80;
  return null;
}

/**
 * Bytes per write in the browser. Android (Chrome) keeps the default 23-byte
 * link and silently CUTS longer "write without response" values, which
 * corrupts the job, so it gets 20. Desktop browsers agree a larger link
 * size; if the printer refuses a large write, sending drops to 20 (see sendToPrinter).
 */
export function webChunkSize(userAgent: string, withoutResponse: boolean): number {
  if (/Android/i.test(userAgent)) return 20;
  return withoutResponse ? 180 : 100;
}

/** One connected printer, whichever way it is reached. */
type Printer = {
  name: string;
  isConnected(): boolean;
  reconnect(): Promise<void>;
  /** Releases the printer (a Bluetooth LE printer accepts one connection: RawBT can't connect while this page holds it). */
  disconnect(): Promise<void>;
  /** Bytes per write that the link accepts. */
  chunkSize(): number;
  write(part: Uint8Array): Promise<void>;
};

// ------------------------------------------------------------ Web Bluetooth
type Characteristic = {
  uuid?: string;
  properties: { write: boolean; writeWithoutResponse: boolean; notify?: boolean };
  writeValueWithoutResponse?: (data: BufferSource) => Promise<void>;
  writeValueWithResponse?: (data: BufferSource) => Promise<void>;
  writeValue?: (data: BufferSource) => Promise<void>;
};
type Service = { uuid?: string; getCharacteristics(): Promise<Characteristic[]> };
type Device = { name?: string; gatt?: { connected: boolean; connect(): Promise<{ getPrimaryServices(): Promise<Service[]> }>; disconnect?: () => void } };
type BluetoothApi = { requestDevice(options: unknown): Promise<Device> };

async function webWritable(device: Device): Promise<Characteristic> {
  const server = await device.gatt!.connect();
  const services = await server.getPrimaryServices();
  const characteristics = await Promise.all(services.map((service) => service.getCharacteristics().catch(() => [] as Characteristic[])));
  const pick = pickPrintCharacteristic(
    services.map((service, i) => ({
      uuid: service.uuid,
      characteristics: characteristics[i].map((c) => ({ uuid: c.uuid, write: c.properties.write, writeWithoutResponse: c.properties.writeWithoutResponse, notify: c.properties.notify })),
    })),
  );
  if (!pick) throw new Error(NO_CHANNEL);
  return characteristics[pick.service][pick.characteristic];
}

async function connectWeb(): Promise<Printer> {
  const bluetooth = (navigator as Navigator & { bluetooth?: BluetoothApi }).bluetooth;
  if (!bluetooth) throw new Error("This browser can't use Bluetooth. Use Chrome or Edge, or share the receipt image to your printer app.");
  const device = await bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: PRINTER_SERVICES });
  let characteristic = await webWritable(device);
  return {
    name: device.name ?? "Bluetooth printer",
    isConnected: () => Boolean(device.gatt?.connected),
    reconnect: async () => {
      characteristic = await webWritable(device);
    },
    disconnect: async () => {
      if (device.gatt?.connected) device.gatt.disconnect?.();
    },
    chunkSize: () => webChunkSize(navigator.userAgent, characteristic.properties.writeWithoutResponse),
    write: (part) => {
      const c = characteristic;
      const write = c.properties.writeWithoutResponse && c.writeValueWithoutResponse ? c.writeValueWithoutResponse.bind(c) : (c.writeValueWithResponse ?? c.writeValue)!.bind(c);
      return write(part as BufferSource);
    },
  };
}

// ------------------------------------------------- Android app (native BLE)
async function connectNative(): Promise<Printer> {
  const { BleClient } = await import("@capacitor-community/bluetooth-le");
  // Printers are only connected to, never used to find the phone's location.
  await BleClient.initialize({ androidNeverForLocation: true });
  if (!(await BleClient.isEnabled())) await BleClient.requestEnable();
  const device = await BleClient.requestDevice({ optionalServices: PRINTER_SERVICES });
  let connected = false;
  let target: { service: string; characteristic: string; withoutResponse: boolean } | null = null;
  let mtu = 23;

  const open = async () => {
    await BleClient.connect(device.deviceId, () => {
      connected = false;
    });
    connected = true;
    target = null;
    const services = await BleClient.getServices(device.deviceId);
    const pick = pickPrintCharacteristic(
      services.map((service) => ({
        uuid: service.uuid,
        characteristics: service.characteristics.map((c) => ({ uuid: c.uuid, write: c.properties.write, writeWithoutResponse: c.properties.writeWithoutResponse, notify: c.properties.notify })),
      })),
    );
    if (pick) {
      const service = services[pick.service];
      const c = service.characteristics[pick.characteristic];
      target = { service: service.uuid, characteristic: c.uuid, withoutResponse: c.properties.writeWithoutResponse };
    }
    if (!target) {
      await BleClient.disconnect(device.deviceId).catch(() => undefined);
      throw new Error(NO_CHANNEL);
    }
    // The plugin asks for a large MTU on connect; use what was agreed (payload = MTU - 3).
    mtu = await BleClient.getMtu(device.deviceId).catch(() => 23);
  };
  await open();

  return {
    name: device.name ?? "Bluetooth printer",
    isConnected: () => connected,
    reconnect: open,
    disconnect: async () => {
      connected = false;
      await BleClient.disconnect(device.deviceId).catch(() => undefined);
    },
    chunkSize: () => bleChunkSize(mtu, target?.withoutResponse ?? false),
    write: (part) => {
      const t = target!;
      const view = new DataView(part.buffer, part.byteOffset, part.byteLength);
      return t.withoutResponse ? BleClient.writeWithoutResponse(device.deviceId, t.service, t.characteristic, view) : BleClient.write(device.deviceId, t.service, t.characteristic, view);
    },
  };
}

/** Bytes per BLE write: what the agreed MTU carries (MTU - 3), capped like the browser path. */
export function bleChunkSize(mtu: number, withoutResponse: boolean): number {
  return Math.max(20, Math.min(withoutResponse ? 180 : 100, mtu - 3));
}

// ------------------------------------------------------------------ public
let current: Printer | null = null;

export function bluetoothAvailable(): boolean {
  if (typeof navigator === "undefined") return false;
  return isNativeApp() || "bluetooth" in navigator;
}

/** Asks the owner to choose a printer and remembers it for this page session. */
export async function connectPrinter(): Promise<string> {
  current = isNativeApp() ? await connectNative() : await connectWeb();
  return current.name;
}

export function connectedPrinterName(): string | null {
  return current?.isConnected() ? current.name : null;
}

/** Lets go of the printer so another app (RawBT) can connect to it. Safe to call when nothing is connected. */
export async function disconnectPrinter(): Promise<void> {
  const printer = current;
  current = null;
  await printer?.disconnect().catch(() => undefined);
}

/**
 * Slower than any 58 / 80 mm portable printer prints (a 58 mm printer at
 * 50 mm/s takes about 19 KB/s), so small printer buffers never overflow.
 */
export const PRINTER_BYTES_PER_SECOND = 8000;
const SMALLEST_WRITE = 20;

/** Plain-language reasons for Bluetooth failures. */
export function printerErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/GATT|NetworkError|disconnected|not connected|connection/i.test(message)) {
    return `The printer stopped responding (${message}). Turn the printer off and on, keep it close to this device, check the paper and battery, then try again.`;
  }
  return message;
}

/**
 * Writes the job in small chunks at a steady pace. If the printer refuses a
 * large write, it drops to 20-byte writes (the size every Bluetooth LE link
 * carries) and resends that part; a printer that went to sleep is reconnected once.
 */
export async function sendToPrinter(job: Uint8Array, onProgress?: (fraction: number) => void): Promise<void> {
  if (!current) throw new Error("Connect a printer first.");
  const printer = current;
  if (!printer.isConnected()) await printer.reconnect();
  let size = printer.chunkSize();
  let reconnected = false;
  const started = Date.now();
  let offset = 0;
  while (offset < job.length) {
    const part = job.subarray(offset, offset + size);
    try {
      await printer.write(part);
    } catch (error) {
      if (size > SMALLEST_WRITE) {
        size = SMALLEST_WRITE; // the link is smaller than assumed: resend this part in small writes
        continue;
      }
      if (!reconnected) {
        reconnected = true;
        await printer.reconnect().catch(() => undefined);
        if (printer.isConnected()) continue;
      }
      throw new Error(printerErrorMessage(error));
    }
    offset += part.length;
    const ahead = (offset / PRINTER_BYTES_PER_SECOND) * 1000 - (Date.now() - started);
    if (ahead > 15) await new Promise((resolve) => setTimeout(resolve, ahead));
    onProgress?.(offset / job.length);
  }
}
