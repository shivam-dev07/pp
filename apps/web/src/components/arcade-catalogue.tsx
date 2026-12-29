export const arcadeGames = [
  { name: 'Switchback', genre: 'Racing' },
  { name: 'Penalty Parade', genre: 'Sport' },
  { name: 'Beacon Bay', genre: 'Memory' },
  { name: 'Castle Shift', genre: 'Co-op' },
  { name: 'Orbit Market', genre: 'Strategy' },
  { name: 'Reef Raiders', genre: 'Strategy' },
  { name: 'Vector Vault', genre: 'Puzzle' },
  { name: 'Sky Freight', genre: 'Co-op' },
  { name: 'Prism Clash', genre: 'Battle' },
  { name: 'Meteor Patrol', genre: 'Co-op' },
  { name: 'Pocket Circuit', genre: 'Logic' },
  { name: 'Summit Club', genre: 'Survival' },
];

export function ArcadeCatalogue() {
  return (
    <section id="arcade" className="mx-auto max-w-6xl scroll-mt-20 px-5 pb-16">
      <p className="text-label font-bold uppercase tracking-[0.14em] text-brand-ink">
        Phone controllers · Six rounds
      </p>
      <h2 className="mt-2 text-h1 font-extrabold tracking-tight">Pocket Arcade</h2>
      <p className="mb-8 mt-2 max-w-2xl text-body text-text-muted">
        Practice with five bots or choose Pocket Arcade in the host lobby to play together.
      </p>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
        {arcadeGames.map(({ name, genre }, index) => (
          <a
            className="overflow-hidden rounded-2xl border border-border bg-surface-raised shadow-sm transition-shadow hover:shadow-lg"
            key={name}
            href={`/arcade.html?game=${String(index)}`}
          >
            <img
              src={`/arcade/cabinet-${String(index)}.svg`}
              width={360}
              height={192}
              loading="lazy"
              alt=""
              className="w-full"
            />
            <div className="p-4">
              <span className="text-label font-semibold text-text-muted">{genre}</span>
              <h3 className="text-h3 font-bold tracking-tight">{name}</h3>
            </div>
          </a>
        ))}
      </div>
    </section>
  );
}
