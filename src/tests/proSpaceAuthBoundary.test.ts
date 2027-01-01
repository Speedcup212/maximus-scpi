import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const app = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf-8');

describe('espace professionnel', () => {
  it('monte le fournisseur d’authentification autour de ProLayout', () => {
    // ProLayout appelle useAuth() : sans AppAuthBoundary, toutes les routes /pro affichent un écran vide.
    const start = app.indexOf("if (currentView.startsWith('pro-'))");
    const block = app.slice(start, app.indexOf("if (currentView === 'expert-login')", start));
    expect(start).toBeGreaterThan(-1);
    expect(block.indexOf('<AppAuthBoundary>')).toBeGreaterThan(-1);
    expect(block.indexOf('<AppAuthBoundary>')).toBeLessThan(block.indexOf('<ProLayout'));
    expect(block.indexOf('</ProLayout>')).toBeLessThan(block.indexOf('</AppAuthBoundary>'));
  });
});
