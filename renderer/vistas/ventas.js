import { collection, doc, onSnapshot, runTransaction, serverTimestamp } from "firebase/firestore";
import { db } from "../firebase.js";
import { formatoCOP, hoyISO, fechaHoraTexto } from "../util.js";
import { gananciaUnitaria } from "../costos.js";

const MEDIOS_TRANSFERENCIA = ["Nequi", "Daviplata", "Bre-B", "Otro"];

export function renderVentas(vista) {
  vista.innerHTML = `
    <h2>Ventas</h2>
    <div class="ventas">
      <div class="card">
        <div class="entrada">
          <input id="codigo" placeholder="Escanea o escribe el código y pulsa Enter" autofocus />
          <input id="cant" type="number" min="1" step="1" value="1" title="Cantidad" />
        </div>
        <p id="msg" class="alerta"></p>
        <div style="overflow:auto"><table>
          <thead><tr><th>Código</th><th>Descripción</th><th class="num">Precio</th><th class="num">Cant.</th><th class="num">Importe</th><th></th></tr></thead>
          <tbody id="carrito"></tbody>
        </table></div>
      </div>
      <div class="card total-box">
        <div>Artículos: <strong id="nprod">0</strong></div>
        <div class="total" id="total">$0</div>
        <button class="btn" id="cobrar" style="width:100%">F12 · Cobrar</button>
        <button class="btn sec" id="cancelar" style="width:100%;margin-top:8px">Cancelar venta</button>
        <p id="ultima" style="color:var(--suave);font-size:13px"></p>
      </div>
    </div>`;

  const codigo = vista.querySelector("#codigo");
  const cant = vista.querySelector("#cant");
  const msg = vista.querySelector("#msg");
  const tbody = vista.querySelector("#carrito");
  const ultima = vista.querySelector("#ultima");

  let productos = [];
  let carrito = []; // {productoId, codigo, descripcion, precio, costo, existencia, cantidad}

  const unsub = onSnapshot(collection(db, "productos"), (snap) => {
    productos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  });
  window.__unsubVista?.();
  window.__unsubVista = unsub;
  window.__f12 = () => cobrar();

  codigo.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    agregarPorCodigo(codigo.value.trim());
  });
  vista.querySelector("#cancelar").addEventListener("click", () => {
    carrito = [];
    msg.textContent = "";
    pintar();
    codigo.focus();
  });
  vista.querySelector("#cobrar").addEventListener("click", cobrar);

  tbody.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-a]");
    if (!b) return;
    const item = carrito.find((i) => i.productoId === b.dataset.id);
    if (!item) return;
    if (b.dataset.a === "mas") item.cantidad++;
    if (b.dataset.a === "menos") item.cantidad = Math.max(1, item.cantidad - 1);
    if (b.dataset.a === "quitar") carrito = carrito.filter((i) => i !== item);
    msg.textContent = "";
    pintar();
    codigo.focus();
  });

  function agregarPorCodigo(texto) {
    msg.textContent = "";
    if (!texto) return;
    const p = productos.find((x) => x.activo !== false && (x.codigo || "") === texto);
    if (!p) {
      msg.textContent = `No existe un producto activo con código ${texto}.`;
      codigo.select();
      return;
    }
    const cantidad = Math.max(1, Number(cant.value) || 1);
    const existente = carrito.find((i) => i.productoId === p.id);
    const total = (existente?.cantidad || 0) + cantidad;
    if (total > (p.existencia || 0)) {
      msg.textContent = `Existencia insuficiente de ${p.descripcion} (hay ${p.existencia || 0}).`;
      return;
    }
    if (existente) {
      existente.cantidad = total;
    } else {
      carrito.push({
        productoId: p.id, codigo: p.codigo || "", descripcion: p.descripcion,
        precio: p.precio || 0, costo: p.costo || 0, existencia: p.existencia || 0, cantidad,
      });
    }
    codigo.value = "";
    cant.value = 1;
    pintar();
    codigo.focus();
  }

  function pintar() {
    tbody.innerHTML = carrito.map((i) => `<tr>
      <td>${esc(i.codigo)}</td>
      <td>${esc(i.descripcion)}</td>
      <td class="num">${formatoCOP(i.precio)}</td>
      <td class="num"><span class="qty">
        <button data-a="menos" data-id="${i.productoId}">−</button>${i.cantidad}<button data-a="mas" data-id="${i.productoId}">+</button>
      </span></td>
      <td class="num">${formatoCOP(i.precio * i.cantidad)}</td>
      <td><button class="btn peligro" data-a="quitar" data-id="${i.productoId}">×</button></td>
    </tr>`).join("") || `<tr><td colspan="6">Sin artículos. Escanea un producto para empezar.</td></tr>`;
    const total = totalCarrito();
    vista.querySelector("#total").textContent = formatoCOP(total);
    vista.querySelector("#nprod").textContent = carrito.reduce((s, i) => s + i.cantidad, 0);
  }

  function totalCarrito() {
    return carrito.reduce((s, i) => s + i.precio * i.cantidad, 0);
  }

  // ---- Cobro: efectivo, transferencia (medio y referencia) o tarjeta ----
  function cobrar() {
    msg.textContent = "";
    if (!carrito.length) {
      msg.textContent = "No hay artículos en la venta.";
      return;
    }
    const total = totalCarrito();
    const dlg = document.createElement("dialog");
    dlg.innerHTML = `
      <form method="dialog" class="card" style="min-width:380px" id="fCobro">
        <h3 style="margin-top:0">Cobrar ${formatoCOP(total)}</h3>
        <div class="grid-form">
          <label>Forma de pago
            <select name="metodo">
              <option value="efectivo">Efectivo</option>
              <option value="transferencia">Transferencia</option>
              <option value="tarjeta">Tarjeta</option>
            </select>
          </label>
          <label class="solo-transf" hidden>Medio
            <select name="medio">${MEDIOS_TRANSFERENCIA.map((m) => `<option>${m}</option>`).join("")}</select>
          </label>
          <label class="solo-transf" hidden>Referencia (opcional)<input name="referencia" /></label>
          <label class="solo-efec">Recibido (COP)<input name="recibido" type="number" min="0" step="1" value="${total}" /></label>
          <label class="solo-efec">Cambio<input name="cambio" disabled /></label>
        </div>
        <p class="alerta" id="errCobro"></p>
        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">
          <button class="btn sec" value="cancel">Cancelar</button>
          <button class="btn" id="confirmar" type="button">Confirmar cobro</button>
        </div>
      </form>`;
    document.body.appendChild(dlg);
    const f = dlg.querySelector("#fCobro");
    const metodo = f.querySelector("[name=metodo]");
    const recibido = f.querySelector("[name=recibido]");
    const cambio = f.querySelector("[name=cambio]");

    const ajustarCampos = () => {
      const m = metodo.value;
      f.querySelectorAll(".solo-transf").forEach((el) => (el.hidden = m !== "transferencia"));
      f.querySelectorAll(".solo-efec").forEach((el) => (el.hidden = m !== "efectivo"));
    };
    const recalcCambio = () => {
      const c = (Number(recibido.value) || 0) - total;
      cambio.value = formatoCOP(Math.max(0, c));
    };
    metodo.addEventListener("change", ajustarCampos);
    recibido.addEventListener("input", recalcCambio);
    ajustarCampos();
    recalcCambio();

    f.querySelector("#confirmar").addEventListener("click", async () => {
      const d = new FormData(f);
      const datos = {
        metodo: d.get("metodo"),
        medio: d.get("metodo") === "transferencia" ? d.get("medio") : "",
        referencia: d.get("metodo") === "transferencia" ? String(d.get("referencia") || "").trim() : "",
        recibido: d.get("metodo") === "efectivo" ? Number(d.get("recibido")) || 0 : total,
      };
      if (datos.metodo === "efectivo" && datos.recibido < total) {
        f.querySelector("#errCobro").textContent = "El efectivo recibido no alcanza para el total.";
        return;
      }
      try {
        const venta = await procesarVenta(datos, total);
        dlg.close();
        dlg.remove();
        carrito = [];
        pintar();
        ultima.textContent = `Venta #${venta.id.slice(0, 6)} registrada · cambio ${formatoCOP(venta.cambio)}`;
        codigo.focus();
      } catch (err) {
        f.querySelector("#errCobro").textContent = err.message;
      }
    });
    dlg.addEventListener("close", () => dlg.remove());
    dlg.showModal();
  }

  // Transacción: valida existencias, descuenta inventario, guarda la venta y sus movimientos.
  // Requiere conexión para validar el stock; si la PC está sin internet, la venta se rechaza.
  async function procesarVenta(pago, total) {
    const dia = hoyISO();
    const items = carrito.map((i) => ({ ...i, importe: i.precio * i.cantidad }));
    const ganancia = items.reduce((s, i) => s + gananciaUnitaria(i.precio, i.costo) * i.cantidad, 0);
    const cambio = pago.metodo === "efectivo" ? Math.max(0, pago.recibido - total) : 0;
    let ventaId = "";

    await runTransaction(db, async (tx) => {
      const leidos = [];
      for (const it of items) {
        const ref = doc(db, "productos", it.productoId);
        const snap = await tx.get(ref);
        if (!snap.exists()) throw new Error(`${it.descripcion} ya no existe.`);
        const ex = snap.data().existencia || 0;
        if (ex < it.cantidad) throw new Error(`Existencia insuficiente de ${it.descripcion} (hay ${ex}).`);
        leidos.push({ ref, ex, it });
      }

      const ventaRef = doc(collection(db, "ventas"));
      ventaId = ventaRef.id;
      const registro = {
        items: items.map((i) => ({
          productoId: i.productoId, codigo: i.codigo, descripcion: i.descripcion,
          precio: i.precio, costo: i.costo, cantidad: i.cantidad, importe: i.importe,
        })),
        total, ganancia, cambio,
        metodo: pago.metodo, medio: pago.medio, referencia: pago.referencia, recibido: pago.recibido,
        dia, fechaTexto: fechaHoraTexto(), creado: serverTimestamp(),
      };
      tx.set(ventaRef, registro);

      for (const { ref, ex, it } of leidos) {
        tx.update(ref, { existencia: ex - it.cantidad });
        tx.set(doc(collection(db, "movimientos")), {
          productoId: it.productoId, tipo: "venta", cantidad: it.cantidad, sentido: "−",
          existenciaAnterior: ex, existenciaResultante: ex - it.cantidad,
          precioVenta: it.precio, costoPromedio: it.costo,
          motivo: `Venta #${ventaRef.id.slice(0, 6)}`, dia, fecha: serverTimestamp(), fechaTexto: fechaHoraTexto(),
        });
      }
    });

    const venta = { id: ventaId, total, cambio, metodo: pago.metodo, medio: pago.medio, referencia: pago.referencia, dia, items };
    // Respaldo local en la PC (se guarda en Documentos\mitienda-respaldos\AAAA-MM-DD).
    await window.mitienda?.guardarRespaldo?.(`venta-${ventaId}.json`, { ...venta, fechaTexto: fechaHoraTexto() });
    return venta;
  }
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
