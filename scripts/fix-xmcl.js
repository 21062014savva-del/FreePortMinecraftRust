/**
 * В пакете @xmcl/unzip с npm поле main указывает на index.ts (publishConfig
 * не применился при публикации). Применяем publishConfig вручную.
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', 'node_modules', '@xmcl');
let fixed = 0;

if (fs.existsSync(root)) {
  for (const name of fs.readdirSync(root)) {
    const pkgPath = path.join(root, name, 'package.json');
    if (!fs.existsSync(pkgPath)) continue;
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const pub = pkg.publishConfig || {};
      let changed = false;
      if (pkg.main && pkg.main.endsWith('.ts') && pub.main) {
        pkg.main = pub.main;
        changed = true;
      }
      if (!pkg.main && pub.main) {
        pkg.main = pub.main;
        changed = true;
      }
      if (pub.module) {
        pkg.module = pub.module;
        changed = true;
      }
      if (changed) {
        fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2));
        fixed += 1;
        console.log(`[fix-xmcl] исправлен package.json: @xmcl/${name}`);
      }
    } catch (e) {
      console.warn(`[fix-xmcl] не удалось обработать @xmcl/${name}:`, e.message);
    }
  }
}

if (fixed === 0) {
  console.log('[fix-xmcl] всё в порядке, правки не требуются');
}
