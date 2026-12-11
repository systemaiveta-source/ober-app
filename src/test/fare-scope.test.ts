import { describe, expect, test } from "bun:test";
import { calculateFareMinor } from "../lib/fare";
import { resolveCityId, selectRateCard, rateForScope } from "../lib/fare-scope";

const MANAGUA = "e8b5c7ad-532e-464c-8163-536ef935d5d5";
const LEON = "ad87bacf-98fd-4fca-9c7c-54fd9bef04a7";
const cities = [
  { id: MANAGUA, country_code: "NI", name: "Managua" },
  { id: LEON, country_code: "NI", name: "León" },
];

// Real Photon reverse result for a Managua point: city is a district, state is Managua.
const photonManagua = { name: "SerAutos", locality: "San Cristóbal", city: "Distrito IV", state: "Managua", country: "Nicaragua", countrycode: "NI" };

describe("city resolution for the quote request", () => {
  test("resolves Managua from Photon's state when city is a district", () => {
    expect(resolveCityId(cities, "NI", photonManagua)).toBe(MANAGUA);
  });
  test("matches names regardless of accents and case", () => {
    expect(resolveCityId(cities, "NI", { city: "LEON" })).toBe(LEON);
  });
  test("returns null when no enabled city matches (country card applies)", () => {
    expect(resolveCityId(cities, "NI", { city: "Ciudad inexistente" })).toBeNull();
    expect(resolveCityId(cities, "CR", photonManagua)).toBeNull();
  });
});

const card = (o: Partial<Parameters<typeof selectRateCard>[0][number]> & { id: string }) => ({
  country_code: "NI", city_id: null as string | null, service_code: "moto_taxi", currency_code: "NIO",
  is_active: true, effective_from: "2026-12-01T00:00:00Z", effective_until: null as string | null, ...o,
});
const services = ["taxi", "moto_taxi", "delivery", "package"] as const;
const now = Date.parse("2026-12-11T16:30:00Z");

describe("fare card selection (all categories)", () => {
  for (const service of services) {
    const rates = [
      card({ id: "country-" + service, service_code: service }),
      card({ id: "managua-" + service, service_code: service, city_id: MANAGUA }),
      card({ id: "other-service", service_code: service === "taxi" ? "moto_taxi" : "taxi", city_id: MANAGUA }),
    ];
    test(`${service}: city card wins when city_id is sent`, () => {
      expect(selectRateCard(rates, { countryCode: "NI", cityId: MANAGUA, serviceCode: service, currencyCode: "NIO" }, now))
        .toEqual({ rate: rates[1]!, scope: "city" });
    });
    test(`${service}: null city uses the country card`, () => {
      expect(selectRateCard(rates, { countryCode: "NI", cityId: null, serviceCode: service, currencyCode: "NIO" }, now)?.rate.id).toBe("country-" + service);
    });
    test(`${service}: city without its own card falls back to the country card`, () => {
      expect(selectRateCard(rates, { countryCode: "NI", cityId: LEON, serviceCode: service, currencyCode: "NIO" }, now))
        .toEqual({ rate: rates[0]!, scope: "country" });
    });
  }
  test("ignores inactive, future and expired city cards", () => {
    const rates = [
      card({ id: "country" }),
      card({ id: "inactive", city_id: MANAGUA, is_active: false }),
      card({ id: "future", city_id: MANAGUA, effective_from: "2027-01-01T00:00:00Z" }),
      card({ id: "expired", city_id: MANAGUA, effective_until: "2026-12-10T00:00:00Z" }),
    ];
    expect(selectRateCard(rates, { countryCode: "NI", cityId: MANAGUA, serviceCode: "moto_taxi", currencyCode: "NIO" }, now)?.rate.id).toBe("country");
  });
  test("ignores other currencies and is independent of row order", () => {
    const a = card({ id: "b-old", city_id: MANAGUA, effective_from: "2026-12-01T00:00:00Z" });
    const b = card({ id: "a-new", city_id: MANAGUA, effective_from: "2026-12-05T00:00:00Z" });
    const usd = card({ id: "usd", city_id: MANAGUA, currency_code: "USD", effective_from: "2026-12-10T00:00:00Z" });
    const m = { countryCode: "NI", cityId: MANAGUA, serviceCode: "moto_taxi", currencyCode: "NIO" };
    expect(selectRateCard([a, b, usd], m, now)?.rate.id).toBe("a-new");
    expect(selectRateCard([usd, b, a], m, now)?.rate.id).toBe("a-new");
  });
  test("admin editor targets the same row the passenger quote uses", () => {
    const rates = [card({ id: "country" }), card({ id: "managua", city_id: MANAGUA })];
    const m = { countryCode: "NI", cityId: MANAGUA, serviceCode: "moto_taxi", currencyCode: "NIO" };
    expect(rateForScope(rates, m, now)?.id).toBe(selectRateCard(rates, m, now)?.rate.id);
    expect(rateForScope(rates, { ...m, cityId: null }, now)?.id).toBe("country");
  });
});

describe("NIO (exponent 0) fares", () => {
  const managuaMoto = { baseFareMinor: 40, bookingFeeMinor: 0, perKilometerMinor: 8, perMinuteMinor: 0, minimumFareMinor: 60, roundingIncrementMinor: 5 };
  const countryMoto = { baseFareMinor: 50, bookingFeeMinor: 0, perKilometerMinor: 10, perMinuteMinor: 0, minimumFareMinor: 80, roundingIncrementMinor: 5 };
  test("23.065 km with the Managua card is C$225, not the country card's C$285", () => {
    expect(calculateFareMinor(managuaMoto, { distanceMeters: 23065, durationSeconds: 2400 })).toBe(225);
    expect(calculateFareMinor(countryMoto, { distanceMeters: 23065, durationSeconds: 2400 })).toBe(285);
  });
  const table: [number, number, number][] = [[5, 80, 100], [10, 120, 150], [15, 160, 200], [20, 200, 250], [25, 240, 300], [30, 280, 350]];
  for (const [km, managua, country] of table) {
    test(`${km} km: Managua C$${managua}, country C$${country}`, () => {
      expect(calculateFareMinor(managuaMoto, { distanceMeters: km * 1000, durationSeconds: 600 })).toBe(managua);
      expect(calculateFareMinor(countryMoto, { distanceMeters: km * 1000, durationSeconds: 600 })).toBe(country);
    });
  }
  test("short trips pay the minimum", () => {
    expect(calculateFareMinor(managuaMoto, { distanceMeters: 2000, durationSeconds: 300 })).toBe(60);
  });
});
