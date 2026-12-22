import logoSvg from "../../public/ober-eats-logo.svg?raw";

export function OberEatsLogo() {
  // Inline the trusted, bundled SVG so currentColor follows the surrounding theme.
  return <span className="ober-eats-logo" dangerouslySetInnerHTML={{ __html: logoSvg }} />;
}