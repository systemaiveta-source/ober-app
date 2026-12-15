import * as React from 'react'
import {
  Body, Button, Container, Head, Heading, Hr, Html, Link, Preview, Section, Text,
} from '@react-email/components'

type EmailProps = {
  firstName?: string
  dashboardUrl?: string
  rideId?: string
  pickup?: string
  destination?: string
  service?: string
  fare?: string
  currency?: string
  driverName?: string
  vehicle?: string
  eta?: string
  reason?: string
  title?: string
  message?: string
  actionUrl?: string
  actionLabel?: string
  supportUrl?: string
}

const green = '#8ee000'
const dark = '#111810'
const muted = '#64705f'

function EmailLayout({ preview, children }: { preview: string; children: React.ReactNode }) {
  return (
    <Html lang="es">
      <Head />
      <Preview>{preview}</Preview>
      <Body style={{ backgroundColor: '#f3f6f0', fontFamily: 'Arial, Helvetica, sans-serif', margin: 0, padding: '28px 12px' }}>
        <Container style={{ backgroundColor: '#ffffff', border: '1px solid #e1e8dc', borderRadius: '16px', margin: '0 auto', maxWidth: '560px', overflow: 'hidden' }}>
          <Section style={{ backgroundColor: dark, padding: '24px 30px' }}>
            <Text style={{ color: green, fontSize: '27px', fontWeight: 800, letterSpacing: '-1px', margin: 0 }}>Ober</Text>
            <Text style={{ color: '#d4dfce', fontSize: '12px', margin: '5px 0 0' }}>Tu mundo en movimiento</Text>
          </Section>
          <Section style={{ padding: '30px' }}>
            {children}
          </Section>
          <Hr style={{ borderColor: '#e8eee4', margin: '0 30px' }} />
          <Section style={{ padding: '18px 30px 24px' }}>
            <Text style={{ color: muted, fontSize: '12px', lineHeight: '19px', margin: 0 }}>
              Este mensaje fue enviado por Ober. Si necesitas ayuda, responde a este correo o visita nuestro sitio.
            </Text>
            <Text style={{ color: muted, fontSize: '11px', margin: '10px 0 0' }}>
              <Link href="https://oberr.app" style={{ color: '#527d18' }}>oberr.app</Link>
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  )
}

function Greeting({ firstName }: { firstName?: string | undefined }) {
  return <Heading style={{ color: dark, fontSize: '23px', lineHeight: '30px', margin: '0 0 14px' }}>Hola{firstName ? ` ${firstName}` : ''},</Heading>
}

function Copy({ children }: { children: React.ReactNode }) {
  return <Text style={{ color: '#354130', fontSize: '15px', lineHeight: '24px', margin: '0 0 16px' }}>{children}</Text>
}

function Action({ href, label }: { href?: string | undefined; label?: string | undefined }) {
  if (!href) return null
  return <Button href={href} style={{ backgroundColor: green, borderRadius: '8px', color: dark, display: 'inline-block', fontSize: '14px', fontWeight: 700, padding: '13px 20px', textDecoration: 'none' }}>{label || 'Abrir Ober'}</Button>
}

function Detail({ label, value }: { label: string; value?: string | undefined }) {
  if (!value) return null
  return <Text style={{ color: '#354130', fontSize: '14px', lineHeight: '22px', margin: '5px 0' }}><strong>{label}:</strong> {value}</Text>
}

export function WelcomeEmail(props: EmailProps) {
  return <EmailLayout preview="Te damos la bienvenida a Ober">
    <Greeting firstName={props.firstName} />
    <Copy>¡Te damos la bienvenida a Ober! Tu cuenta está lista para que puedas solicitar viajes, hacer entregas y moverte con más facilidad.</Copy>
    <Copy>Gracias por formar parte de nuestra comunidad. Estamos aquí para ayudarte en cada recorrido.</Copy>
    <Action href={props.dashboardUrl || 'https://oberr.app'} label="Entrar a Ober" />
  </EmailLayout>
}

export function RideRequestedEmail(props: EmailProps) {
  return <EmailLayout preview="Recibimos tu solicitud de viaje">
    <Greeting firstName={props.firstName} />
    <Copy>Recibimos tu solicitud de viaje. Estamos buscando un conductor para ti.</Copy>
    <Detail label="Servicio" value={props.service} />
    <Detail label="Recogida" value={props.pickup} />
    <Detail label="Destino" value={props.destination} />
    <Detail label="Tarifa estimada" value={props.fare && props.currency ? `${props.currency} ${props.fare}` : props.fare} />
    <Copy>Te avisaremos cuando un conductor acepte el viaje.</Copy>
  </EmailLayout>
}

export function DriverNewRideEmail(props: EmailProps) {
  return <EmailLayout preview="Tienes una nueva solicitud de viaje en Ober">
    <Greeting firstName={props.firstName} />
    <Copy>Tienes una nueva solicitud de viaje disponible. Abre Ober para revisar los detalles y responder desde la aplicación.</Copy>
    <Detail label="Recogida" value={props.pickup} />
    <Detail label="Destino" value={props.destination} />
    <Detail label="Servicio" value={props.service} />
    <Detail label="Tarifa estimada" value={props.fare && props.currency ? `${props.currency} ${props.fare}` : props.fare} />
    <Action href={props.dashboardUrl || 'https://oberr.app/chofer'} label="Ver solicitud en Ober" />
  </EmailLayout>
}

export function RideAcceptedEmail(props: EmailProps) {
  return <EmailLayout preview="Un conductor aceptó tu viaje">
    <Greeting firstName={props.firstName} />
    <Copy>¡Buenas noticias! Un conductor aceptó tu viaje y se dirige al punto de recogida.</Copy>
    <Detail label="Conductor" value={props.driverName} />
    <Detail label="Vehículo" value={props.vehicle} />
    <Detail label="Tiempo estimado" value={props.eta} />
    <Detail label="Punto de recogida" value={props.pickup} />
  </EmailLayout>
}

export function DriverArrivingEmail(props: EmailProps) {
  return <EmailLayout preview="Tu conductor está llegando">
    <Greeting firstName={props.firstName} />
    <Copy>Tu conductor está llegando al punto de recogida. Por favor, mantente atento y preparado.</Copy>
    <Detail label="Conductor" value={props.driverName} />
    <Detail label="Tiempo estimado" value={props.eta} />
    <Detail label="Recogida" value={props.pickup} />
  </EmailLayout>
}

export function RideStartedEmail(props: EmailProps) {
  return <EmailLayout preview="Tu viaje con Ober ha comenzado">
    <Greeting firstName={props.firstName} />
    <Copy>Tu viaje ha comenzado. Puedes seguir el recorrido desde la aplicación Ober.</Copy>
    <Detail label="Destino" value={props.destination} />
    <Detail label="Conductor" value={props.driverName} />
    <Action href="https://oberr.app" label="Abrir Ober" />
  </EmailLayout>
}

export function RideCompletedEmail(props: EmailProps) {
  return <EmailLayout preview="Tu viaje con Ober ha finalizado">
    <Greeting firstName={props.firstName} />
    <Copy>Tu viaje ha finalizado. Gracias por elegir Ober para moverte.</Copy>
    <Detail label="Destino" value={props.destination} />
    <Detail label="Importe" value={props.fare && props.currency ? `${props.currency} ${props.fare}` : props.fare} />
    <Copy>¡Esperamos acompañarte en tu próximo recorrido!</Copy>
  </EmailLayout>
}

export function RideCancelledEmail(props: EmailProps) {
  return <EmailLayout preview="Actualización sobre tu viaje de Ober">
    <Greeting firstName={props.firstName} />
    <Copy>Te informamos que tu viaje fue cancelado.</Copy>
    <Detail label="Motivo" value={props.reason} />
    <Copy>Si consideras que esto fue un error, comunícate con soporte desde Ober.</Copy>
    <Action href="https://oberr.app" label="Abrir Ober" />
  </EmailLayout>
}

export function DriverApprovedEmail(props: EmailProps) {
  return <EmailLayout preview="Tu cuenta de conductor fue aprobada">
    <Greeting firstName={props.firstName} />
    <Copy>¡Tu solicitud para conducir con Ober fue aprobada! Ya puedes ingresar a tu panel y completar los pasos necesarios para comenzar a recibir servicios.</Copy>
    <Action href={props.dashboardUrl || 'https://oberr.app/chofer'} label="Entrar al panel de conductor" />
  </EmailLayout>
}

export function DriverRejectedEmail(props: EmailProps) {
  return <EmailLayout preview="Hay una actualización sobre tu solicitud de conductor">
    <Greeting firstName={props.firstName} />
    <Copy>Hemos revisado tu solicitud para conducir con Ober y, por el momento, no fue aprobada.</Copy>
    <Detail label="Observación" value={props.reason} />
    <Copy>Si necesitas aclarar algún dato, comunícate con nuestro equipo de soporte.</Copy>
    <Action href={props.supportUrl || 'https://oberr.app'} label="Contactar soporte" />
  </EmailLayout>
}

export function AdminNoticeEmail(props: EmailProps) {
  return <EmailLayout preview={props.title || 'Tienes una nueva notificación de Ober'}>
    <Greeting firstName={props.firstName} />
    <Heading style={{ color: dark, fontSize: '19px', lineHeight: '26px', margin: '0 0 14px' }}>{props.title || 'Notificación de Ober'}</Heading>
    <Copy>{props.message || 'Tienes una nueva comunicación importante de Ober.'}</Copy>
    <Action href={props.actionUrl} label={props.actionLabel || 'Ver detalles'} />
  </EmailLayout>
}
