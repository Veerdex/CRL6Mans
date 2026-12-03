export function SponsorContactLines({
  name,
  email,
  discord,
}: {
  name: string;
  email: string;
  discord: string | null;
}) {
  return (
    <div className="space-y-0.5">
      <p>
        <span className="text-zinc-500">Name: </span>
        <span className="text-zinc-200">{name}</span>
      </p>
      <p>
        <span className="text-zinc-500">Email: </span>
        <a href={`mailto:${email}`} className="break-all text-indigo-400 hover:text-indigo-300">
          {email}
        </a>
      </p>
      <p>
        <span className="text-zinc-500">Discord: </span>
        {discord ? <span className="text-zinc-200">{discord}</span> : <span className="text-zinc-600">Not given</span>}
      </p>
    </div>
  );
}
