/** A team's Discord server picture, or its first letter when the server has none. */
export function TeamIcon({ name, url, size = 40 }: { name: string; url?: string | null; size?: number }) {
  const style = { width: size, height: size, fontSize: size * .45 };
  return url
    ? <img className="team-icon" src={url} alt="" width={size} height={size} loading="lazy" style={style} />
    : <span className="team-icon team-icon-letter" aria-hidden="true" style={style}>{name.slice(0, 1).toUpperCase()}</span>;
}
