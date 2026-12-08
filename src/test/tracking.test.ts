import { describe, expect, it } from "vitest";
import { isTrackedService, shouldPublishLocation, validDriverLocation } from "@/lib/tracking";
describe("seguimiento de recorridos", () => {
  it.each(["accepted", "arriving", "in_progress"])("comparte durante %s sin depender de disponibilidad", (status) => {
    expect(shouldPublishLocation("chofer", [{ driver_id: "chofer", status }])).toBe(true);
  });
  it.each(["completed", "cancelled", "requested"])("no comparte durante %s", (status) => {
    expect(isTrackedService({ driver_id: "chofer", status })).toBe(false);
  });
  it("no publica ubicación para un servicio de otro chofer", () => {
    expect(shouldPublishLocation("otro", [{ driver_id: "chofer", status: "in_progress" }])).toBe(false);
  });
  it("no sigue servicios sin chofer", () => {
    expect(isTrackedService({ driver_id: null, status: "accepted" })).toBe(false);
  });
  it("rechaza ubicaciones inválidas y acepta coordenadas GPS", () => {
    expect(validDriverLocation({ latitude: 12, longitude: -86, recorded_at: "2026-12-08T07:00:00Z" })).toBe(true);
    expect(validDriverLocation({ latitude: 91, longitude: -86, recorded_at: "2026-12-08T07:00:00Z" })).toBe(false);
    expect(validDriverLocation({ latitude: 12, longitude: NaN, recorded_at: "fecha" })).toBe(false);
  });
});
