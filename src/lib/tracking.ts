export type TrackingService = { driver_id: string | null; status: string };
export function isTrackedService(service: TrackingService): boolean {
  return Boolean(service.driver_id) && ["accepted", "arriving", "in_progress"].includes(service.status);
}
export function shouldPublishLocation(driverId: string, services: TrackingService[]): boolean {
  return services.some((service) => service.driver_id === driverId && isTrackedService(service));
}
export type DriverLocation = { latitude: number; longitude: number; recorded_at: string };
export function validDriverLocation(value: DriverLocation): boolean {
  return Number.isFinite(value.latitude) && Math.abs(value.latitude) <= 90 &&
    Number.isFinite(value.longitude) && Math.abs(value.longitude) <= 180 &&
    Number.isFinite(Date.parse(value.recorded_at));
}
