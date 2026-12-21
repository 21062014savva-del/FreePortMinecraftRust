/**
 * Общее состояние рантайма: занятость операций и запущенная игра.
 */
const state = {
  /** @type {null | {kind:'install'|'launch', loader:string, startedAt:number}} */
  busy: null,
  /** @type {null | {proc: import('child_process').ChildProcess, versionId:string, loader:string, startedAt:number, stopLog:()=>void}} */
  game: null,
};

function snapshot() {
  return {
    busy: state.busy,
    game: state.game
      ? {
          versionId: state.game.versionId,
          loader: state.game.loader,
          startedAt: state.game.startedAt,
        }
      : null,
  };
}

module.exports = { state, snapshot };
