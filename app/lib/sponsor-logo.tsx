// A sponsor's logo drawn in its own shape: fixed height, natural width, no
// frame and no crop. Sponsors' logos are wordmarks, badges and icons alike, so
// forcing them into one square cut the edges off anything that wasn't square.
// The width cap keeps a very long wordmark from pushing the name off the line.
export function SponsorLogo({ src, alt, height }: { src: string; alt: string; height: number }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      className="w-auto shrink-0 object-contain"
      style={{ height, maxWidth: `min(${height * 4}px, 100%)` }}
    />
  );
}
