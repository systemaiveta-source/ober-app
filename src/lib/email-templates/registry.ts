import type { ComponentType } from 'react'
import {
  AdminNoticeEmail,
  DriverApprovedEmail,
  DriverArrivingEmail,
  DriverNewRideEmail,
  DriverRejectedEmail,
  RideAcceptedEmail,
  RideCancelledEmail,
  RideCompletedEmail,
  RideRequestedEmail,
  RideStartedEmail,
  WelcomeEmail,
} from './templates'

export interface TemplateEntry {
  component: ComponentType<any>
  subject: string | ((data: Record<string, any>) => string)
  displayName?: string
  previewData?: Record<string, any>
  /** Fixed recipient — overrides caller-provided recipientEmail when set. */
  to?: string
}

/**
 * Registered transactional templates. Keep promotional campaigns out of this
 * registry until they are sent with marketing purpose and consent/unsubscribe
 * handling rather than the transactional sender.
 */
export const TEMPLATES: Record<string, TemplateEntry> = {
  welcome: {
    component: WelcomeEmail,
    subject: 'Te damos la bienvenida a Ober',
    displayName: 'Bienvenida de usuario',
    previewData: { firstName: 'María', dashboardUrl: 'https://oberr.app' },
  },
  ride_requested: {
    component: RideRequestedEmail,
    subject: 'Recibimos tu solicitud de viaje',
    displayName: 'Viaje solicitado - pasajero',
    previewData: { firstName: 'María', service: 'Taxi', pickup: 'Centro de Managua', destination: 'Aeropuerto', fare: '180.00', currency: 'NIO' },
  },
  driver_new_ride: {
    component: DriverNewRideEmail,
    subject: 'Nueva solicitud de viaje disponible',
    displayName: 'Nueva solicitud - conductor',
    previewData: { firstName: 'Carlos', pickup: 'Centro de Managua', destination: 'Aeropuerto', service: 'Taxi', fare: '180.00', currency: 'NIO', dashboardUrl: 'https://oberr.app/chofer' },
  },
  ride_accepted: {
    component: RideAcceptedEmail,
    subject: 'Un conductor aceptó tu viaje',
    displayName: 'Viaje aceptado - pasajero',
    previewData: { firstName: 'María', driverName: 'Carlos', vehicle: 'Toyota Corolla • ABC-123', eta: '5 minutos', pickup: 'Centro de Managua' },
  },
  driver_arriving: {
    component: DriverArrivingEmail,
    subject: 'Tu conductor está llegando',
    displayName: 'Conductor llegando',
    previewData: { firstName: 'María', driverName: 'Carlos', eta: '2 minutos', pickup: 'Centro de Managua' },
  },
  ride_started: {
    component: RideStartedEmail,
    subject: 'Tu viaje con Ober ha comenzado',
    displayName: 'Viaje iniciado',
    previewData: { firstName: 'María', destination: 'Aeropuerto', driverName: 'Carlos' },
  },
  ride_completed: {
    component: RideCompletedEmail,
    subject: 'Tu viaje con Ober ha finalizado',
    displayName: 'Viaje completado',
    previewData: { firstName: 'María', destination: 'Aeropuerto', fare: '180.00', currency: 'NIO' },
  },
  ride_cancelled: {
    component: RideCancelledEmail,
    subject: 'Actualización sobre tu viaje de Ober',
    displayName: 'Viaje cancelado',
    previewData: { firstName: 'María', reason: 'El viaje fue cancelado desde la aplicación.' },
  },
  driver_approved: {
    component: DriverApprovedEmail,
    subject: 'Tu cuenta de conductor fue aprobada',
    displayName: 'Conductor aprobado',
    previewData: { firstName: 'Carlos', dashboardUrl: 'https://oberr.app/chofer' },
  },
  driver_rejected: {
    component: DriverRejectedEmail,
    subject: 'Hay una actualización sobre tu solicitud de conductor',
    displayName: 'Conductor no aprobado',
    previewData: { firstName: 'Carlos', reason: 'Necesitamos actualizar la documentación del vehículo.' },
  },
  admin_notice: {
    component: AdminNoticeEmail,
    subject: (data) => data["title"] || 'Notificación de Ober',
    displayName: 'Aviso administrativo',
    previewData: { firstName: 'María', title: 'Aviso importante', message: 'Tenemos una actualización importante para ti.', actionUrl: 'https://oberr.app', actionLabel: 'Ver detalles' },
  },
}
