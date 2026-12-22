// 한 시즌 전체로 가중치를 학습해 web/model.json 에 저장한다.   node tools/train.mjs 2026
import { writeFileSync } from 'node:fs';
import { loadGames, loadRoster, train } from './lib.mjs';
import { FEATURES } from '../web/engine.js';

const season = +process.argv[2] || 2026;
const weights = train(loadGames(season), loadRoster(season));
writeFileSync(new URL('../web/model.json', import.meta.url), JSON.stringify({ trainedOn: season, features: FEATURES, weights }, null, 1) + '\n');
FEATURES.forEach((f, i) => console.log(f.padEnd(10), weights[i]));
