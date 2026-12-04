export function renderPendiente(nombre) {
  return (vista) => {
    vista.innerHTML = `
      <h2>${nombre}</h2>
      <div class="card"><p>Este módulo está pendiente de implementar en una etapa posterior.</p></div>`;
    window.__unsubVista?.();
    window.__unsubVista = null;
  };
}
