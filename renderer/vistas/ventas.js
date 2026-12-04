export function renderVentas(vista) {
  vista.innerHTML = `
    <h2>Ventas</h2>
    <div class="card">
      <p>La pantalla de cobro (F1) llega en la <strong>etapa 2</strong>: escaneo de código de barras,
      cobro en efectivo, transferencia (Nequi, Daviplata, Bre-B) o tarjeta, y respaldo automático al cobrar.</p>
    </div>`;
  window.__unsubVista?.();
  window.__unsubVista = null;
}
