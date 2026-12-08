export const GOOGLE_DISABLED_MESSAGE = "El acceso con Google aún no está activado en Ober. El administrador debe habilitar Google en Supabase → Authentication → Providers. Mientras tanto, puedes continuar con tu correo.";

export async function checkGoogleProvider(url: string, publicKey: string, request: typeof fetch = fetch): Promise<void> {
  const response = await request(url + "/auth/v1/settings", {
    headers: { apikey: publicKey }, cache: "no-store",
  });
  if (!response.ok) throw new Error("No pudimos verificar el acceso con Google. Intenta de nuevo o continúa con tu correo.");
  const settings = await response.json() as { external?: { google?: boolean } };
  if (settings.external?.google === false) throw new Error(GOOGLE_DISABLED_MESSAGE);
  if (settings.external?.google !== true) throw new Error("No pudimos verificar la configuración de Google. Continúa con tu correo o intenta de nuevo.");
}
