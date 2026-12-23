import { isNativeApp } from "@/lib/native/platform";
import { chunks } from "./escpos";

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

const NO_CHANNEL = "This device has no writable print channel. Is it an ESC/POS Bluetooth (BLE) printer?";

/** One connected printer, whichever way it is reached. */
type Printer = {
  name: string;
  isConnected(): boolean;
  reconnect(): Promise<void>;
  /** Bytes per write that the link accepts. */
  chunkSize(): number;
  write(part: Uint8Array): Promise<void>;
};

// ------------------------------------------------------------ Web Bluetooth
type Characteristic = {
  properties: { write: boolean; writeWithoutResponse: boolean };
  writeValueWithoutResponse?: (data: BufferSource) => Promise<void>;
  writeValueWithResponse?: (data: BufferSource) => Promise<void>;
  writeValue?: (data: BufferSource) => Promise<void>;
};
type Service = { getCharacteristics(): Promise<Characteristic[]> };
type Device = { name?: string; gatt?: { connected: boolean; connect(): Promise<{ getPrimaryServices(): Promise<Service[]> }> } };
type BluetoothApi = { requestDevice(options: unknown): Promise<Device> };

async function webWritable(device: Device): Promise<Characteristic> {
  const server = await device.gatt!.connect();
  for (const service of await server.getPrimaryServices()) {
    for (const c of await service.getCharacteristics()) if (c.properties.writeWithoutResponse || c.properties.write) return c;
  }
  throw new Error(NO_CHANNEL);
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
    chunkSize: () => (characteristic.properties.writeWithoutResponse ? 180 : 100),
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
    for (const service of await BleClient.getServices(device.deviceId)) {
      const c = service.characteristics.find((x) => x.properties.writeWithoutResponse || x.properties.write);
      if (c) {
        target = { service: service.uuid, characteristic: c.uuid, withoutResponse: c.properties.writeWithoutResponse };
        break;
      }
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

/** Writes the job in small chunks, reconnecting once if the printer went to sleep. */
export async function sendToPrinter(job: Uint8Array, onProgress?: (fraction: number) => void): Promise<void> {
  if (!current) throw new Error("Connect a printer first.");
  if (!current.isConnected()) await current.reconnect();
  const parts = chunks(job, current.chunkSize());
  for (let i = 0; i < parts.length; i++) {
    await current.write(parts[i]);
    // Let small printer buffers drain.
    if (i % 20 === 19) await new Promise((resolve) => setTimeout(resolve, 30));
    onProgress?.((i + 1) / parts.length);
  }
}
