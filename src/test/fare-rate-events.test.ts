import { describe, expect, test as it } from "bun:test";
import { fareChangeAffectsQuote, parseFareRateChange } from "../lib/fare-rate-events";

const managua = "11111111-1111-1111-1111-111111111111";
const scope = { countryCode: "NI", cityId: managua, serviceCode: "moto_taxi", currencyCode: "NIO" };

describe("fare rate change matching", () => {
  it("refreshes for the passenger's city card and the country card", () => {
    expect(fareChangeAffectsQuote({ country_code: "NI", city_id: managua, service_code: "moto_taxi", currency_code: "NIO" }, scope)).toBe(true);
    expect(fareChangeAffectsQuote({ country_code: "ni", city_id: null, service_code: "moto_taxi", currency_code: "nio" }, scope)).toBe(true);
  });
  it("ignores other cities, services, currencies and countries", () => {
    expect(fareChangeAffectsQuote({ country_code: "NI", city_id: "other", service_code: "moto_taxi", currency_code: "NIO" }, scope)).toBe(false);
    expect(fareChangeAffectsQuote({ country_code: "NI", city_id: null, service_code: "taxi", currency_code: "NIO" }, scope)).toBe(false);
    expect(fareChangeAffectsQuote({ country_code: "NI", city_id: null, service_code: "moto_taxi", currency_code: "USD" }, scope)).toBe(false);
    expect(fareChangeAffectsQuote({ country_code: "CR", city_id: null, service_code: "moto_taxi", currency_code: "NIO" }, scope)).toBe(false);
  });
  it("a city card change does not affect a passenger without a resolved city", () => {
    expect(fareChangeAffectsQuote({ country_code: "NI", city_id: managua, service_code: "moto_taxi", currency_code: "NIO" }, { ...scope, cityId: null })).toBe(false);
  });
  it("rejects malformed payloads", () => {
    expect(parseFareRateChange({ country_code: "NI" })).toBeNull();
    expect(parseFareRateChange({ country_code: "NI", service_code: "taxi", currency_code: "NIO", city_id: "" })?.city_id).toBeNull();
  });
});
