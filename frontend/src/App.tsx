interface ModuleCard {
  name: string;
  description: string;
}

const PLANNED_MODULES: ModuleCard[] = [
  {
    name: 'Visual Workflows',
    description: 'Compose reusable automation steps with clear inputs and outputs.',
  },
  {
    name: 'AI Core',
    description: 'Connect modular model providers and prompt templates cleanly.',
  },
  {
    name: 'Execution Engine',
    description: 'Run, inspect, and extend deterministic workflow pipelines.',
  },
];

function App() {
  return (
    <main className="page">
      <section className="hero">
        <span className="badge">Foundation Ready</span>
        <h1>AgentFlow</h1>
        <p className="subtitle">
          A modular AI workflow automation platform built for clarity,
          extensibility, and control.
        </p>
      </section>

      <section className="modules" aria-label="Planned platform modules">
        {PLANNED_MODULES.map((module) => (
          <article key={module.name} className="card">
            <h2>{module.name}</h2>
            <p>{module.description}</p>
          </article>
        ))}
      </section>
    </main>
  );
}

export default App;

