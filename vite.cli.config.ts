import { defineConfig } from 'vite';

/** Builds the command-line tools (database setup, migrations, invites and the report) into build/cli, next to the web server. */
export default defineConfig({
  build: {
    ssr: true,
    target: 'node24',
    outDir: 'build/cli',
    emptyOutDir: true,
    rollupOptions: {
      input: { 'deploy-migrate': 'src/cli/deploy-migrate.ts', invite: 'src/cli/invite.ts', migrate: 'src/cli/migrate.ts', report: 'src/cli/report.ts', 'setup-database': 'src/cli/setup-database.ts' },
      output: { format: 'esm', entryFileNames: '[name].js' }
    }
  }
});
