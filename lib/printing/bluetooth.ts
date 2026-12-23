import { chunks } from "./escpos";

/**
 * Sends a print job to a Bluetooth LE thermal printer with Web Bluetooth
 * (Chrome / Edge on Android, Windows, macOS, ChromeOS). The owner picks the
 * printer in the browser's own dialog; the page never scans silently.
 * Classic-Bluetooth-only printers aren't reachable this way: use "Share
 * image" with the printer's app, or print through the system driver.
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

type Characteristic = {
  properties: { write: boolean; writeWithoutResponse: boolean };
  writeValueWithoutResponse?: (data: BufferSource) => Promise<void>;
  writeValueWithResponse?: (data: BufferSource) => Promise<void>;
  writeValue?: (data: BufferSource) => Promise<void>;
};
type Service = { getCharacteristics(): Promise<Characteristic[]> };
type Device = { name?: string; gatt?: { connected: boolean; connect(): Promise<{ getPrimaryServices(): Promise<Service[]> }> } };
type BluetoothApi = { requestDevice(options: unknown): Promise<Device> };

export function bluetoothAvailable(): boolean {
  return typeof navigator !== "undefined" && "bluetooth" in navigator;
}

let current: { device: Device; characteristic: Characteristic } | null = null;

async function writable(device: Device): Promise<Characteristic> {
  const server = await device.gatt!.connect();
  for (const service of await server.getPrimaryServices()) {
    for (const c of await service.getCharacteristics()) if (c.properties.writeWithoutResponse || c.properties.write) return c;
  }
  throw new Error("This device has no writable print channel. Is it an ESC/POS Bluetooth (BLE) printer?");
}

/** Asks the owner to choose a printer (browser dialog) and remembers it for this page session. */
export async function connectPrinter(): Promise<string> {
  const bluetooth = (navigator as Navigator & { bluetooth?: BluetoothApi }).bluetooth;
  if (!bluetooth) throw new Error("This browser can't use Bluetooth. Use Chrome or Edge, or share the receipt image to your printer app.");
  const device = await bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: PRINTER_SERVICES });
  current = { device, characteristic: await writable(device) };
  return device.name ?? "Bluetooth printer";
}

export function connectedPrinterName(): string | null {
  return current?.device.gatt?.connected ? (current.device.name ?? "Bluetooth printer") : null;
}

/** Writes the job in small chunks, reconnecting once if the printer went to sleep. */
export async function sendToPrinter(job: Uint8Array, onProgress?: (fraction: number) => void): Promise<void> {
  if (!current) throw new Error("Connect a printer first.");
  if (!current.device.gatt?.connected) current.characteristic = await writable(current.device);
  const c = current.characteristic;
  const write = c.properties.writeWithoutResponse && c.writeValueWithoutResponse ? c.writeValueWithoutResponse.bind(c) : (c.writeValueWithResponse ?? c.writeValue)!.bind(c);
  const parts = chunks(job, c.properties.writeWithoutResponse ? 180 : 100);
  for (let i = 0; i < parts.length; i++) {
    await write(parts[i] as BufferSource);
    // Let small printer buffers drain.
    if (i % 20 === 19) await new Promise((resolve) => setTimeout(resolve, 30));
    onProgress?.((i + 1) / parts.length);
  }
}
