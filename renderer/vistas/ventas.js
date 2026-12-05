import {
  collection, doc, onSnapshot, query, where, runTransaction, serverTimestamp, setDoc,
} from "firebase/firestore";
import QRCode from "qrcode";
import { db, WEB_URL } from "../firebase.js";
import { formatoCOP, hoyISO, fechaHoraTexto } from "../util.js";
import { gananciaUnitaria } from "../costos.js";

const MEDIOS_DEFECTO = ["Nequi", "Daviplata", "Bre-B", "Otro"];
const medios = () => window.__config?.mediosTransferencia?.length ? window.__config.mediosTransferencia : MEDIOS_DEFECTO;

// Solo muestra las formas de pago activas en Configuración.
function formasHTML() {
  const f = window.__config?.formasPago || {};
  return [["efectivo", "Efectivo"], ["transferencia", "Transferencia"], ["tarjeta", "Tarjeta"], ["credito", "Crédito (fiado)"]]
    .filter(([k]) => f[k] !== false)
    .map(([k, t]) => `<option value="${k}">${t}</option>`).join("");
}

// Impuesto incluido en el precio: se calcula sobre el total y no cambia el monto cobrado.
function impuestoIncluido(total) {
  const tasa = Number(window.__config?.impuestoTasa) || 0;
  return tasa > 0 ? Math.round((total - total / (1 + tasa / 100)) * 100) / 100 : 0;
}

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
        <button class="btn sec" id="vincular" style="width:100%;margin-top:8px">Vincular celular (QR)</button>
        <p id="ultima" style="color:var(--suave);font-size:13px"></p>
      </div>
    </div>`;

  const codigo = vista.querySelector("#codigo");
  const cant = vista.querySelector("#cant");
  const msg = vista.querySelector("#msg");
  const tbody = vista.querySelector("#carrito");
  const ultima = vista.querySelector("#ultima");

  let productos = [];
  let clientes = [];
  let primeraCarga = true;
  let carrito = []; // {productoId, codigo, descripcion, precio, costo, existencia, cantidad}

  const unsubs = [
    onSnapshot(collection(db, "productos"), (snap) => {
      productos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    }),
    onSnapshot(collection(db, "clientes"), (snap) => {
      clientes = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    }),
    // Ventas hechas desde el celular: se guarda su respaldo en la PC al llegar.
    onSnapshot(query(collection(db, "ventas"), where("origen", "==", "celular"), where("dia", "==", hoyISO())), (snap) => {
      if (primeraCarga) { primeraCarga = false; return; }
      snap.docChanges().forEach((ch) => {
        if (ch.type === "added" && !snap.metadata.fromCache) {
          window.mitienda?.guardarRespaldo?.(`venta-celular-${ch.doc.id}.json`, { id: ch.doc.id, ...ch.doc.data() });
        }
      });
    }),
  ];
  window.__unsubVista?.();
  window.__unsubVista = () => unsubs.forEach((u) => u());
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
  vista.querySelector("#vincular").addEventListener("click", vincularCelular);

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
    vista.querySelector("#total").textContent = formatoCOP(totalCarrito());
    vista.querySelector("#nprod").textContent = carrito.reduce((s, i) => s + i.cantidad, 0);
  }

  function totalCarrito() {
    return carrito.reduce((s, i) => s + i.precio * i.cantidad, 0);
  }

  // ---- Vincular celular: crea una caja y muestra el QR ----
  async function vincularCelular() {
    const id = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
    await setDoc(doc(db, "cajas", id), { activa: true, creada: serverTimestamp(), origen: "pc" });
    const url = `${WEB_URL}/?caja=${id}`;
    const png = await QRCode.toDataURL(url, { width: 280, margin: 2 });
    const dlg = document.createElement("dialog");
    dlg.innerHTML = `
      <div class="card" style="text-align:center;min-width:320px">
        <h3 style="margin-top:0">Vincula tu celular</h3>
        <img src="${png}" alt="QR de la caja" style="background:#fff;padding:8px;border-radius:8px" />
        <p style="font-size:13px;color:var(--suave);word-break:break-all">${url}</p>
        <p style="font-size:13px">Escanea el QR con la cámara del celular. El celular queda anclado a esta caja.</p>
        <button class="btn" value="cancel" style="margin-top:8px">Cerrar</button>
      </div>`;
    document.body.appendChild(dlg);
    dlg.addEventListener("close", () => dlg.remove());
    dlg.showModal();
  }

  // ---- Cobro: efectivo, transferencia (medio y referencia), tarjeta o crédito a cliente ----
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
            <select name="metodo">${formasHTML()}</select>
          </label>
          <label class="solo-transf" hidden>Medio
            <select name="medio">${medios().map((m) => `<option>${m}</option>`).join("")}</select>
          </label>
          <label class="solo-transf" hidden>Referencia (opcional)<input name="referencia" /></label>
          <label class="solo-efec">Recibido (COP)<input name="recibido" type="number" min="0" step="1" value="${total}" /></label>
          <label class="solo-efec">Cambio<input name="cambio" disabled /></label>
          <label class="solo-cred" hidden>Cliente
            <select name="cliente">
              <option value="">Selecciona…</option>
              ${clientes.map((c) => `<option value="${c.id}">${esc(c.nombre)}</option>`).join("")}
            </select>
          </label>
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
      f.querySelectorAll(".solo-cred").forEach((el) => (el.hidden = m !== "credito"));
    };
    const recalcCambio = () => {
      cambio.value = formatoCOP(Math.max(0, (Number(recibido.value) || 0) - total));
    };
    metodo.addEventListener("change", ajustarCampos);
    recibido.addEventListener("input", recalcCambio);
    ajustarCampos();
    recalcCambio();

    f.querySelector("#confirmar").addEventListener("click", async () => {
      const d = new FormData(f);
      const m = d.get("metodo");
      const datos = {
        metodo: m,
        medio: m === "transferencia" ? d.get("medio") : "",
        referencia: m === "transferencia" ? String(d.get("referencia") || "").trim() : "",
        recibido: m === "efectivo" ? Number(d.get("recibido")) || 0 : total,
        clienteId: m === "credito" ? d.get("cliente") : "",
      };
      if (m === "efectivo" && datos.recibido < total) {
        f.querySelector("#errCobro").textContent = "El efectivo recibido no alcanza para el total.";
        return;
      }
      if (m === "credito" && !datos.clienteId) {
        f.querySelector("#errCobro").textContent = "Selecciona el cliente para la venta a crédito.";
        return;
      }
      try {
        const venta = await procesarVenta(datos, total);
        dlg.close();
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

  // Transacción: valida existencias, descuenta inventario, guarda la venta, sus movimientos
  // y, si es a crédito, aumenta el saldo del cliente.
  async function procesarVenta(pago, total) {
    const dia = hoyISO();
    const items = carrito.map((i) => ({ ...i, importe: i.precio * i.cantidad }));
    const ganancia = items.reduce((s, i) => s + gananciaUnitaria(i.precio, i.costo) * i.cantidad, 0);
    const cambio = pago.metodo === "efectivo" ? Math.max(0, pago.recibido - total) : 0;
    const impuesto = impuestoIncluido(total);
    const cliente = pago.clienteId ? clientes.find((c) => c.id === pago.clienteId) : null;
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
      let clienteRef = null;
      let saldoAnt = 0;
      if (cliente) {
        clienteRef = doc(db, "clientes", cliente.id);
        const snapC = await tx.get(clienteRef);
        saldoAnt = snapC.data()?.saldo || 0;
      }

      const ventaRef = doc(collection(db, "ventas"));
      ventaId = ventaRef.id;
      tx.set(ventaRef, {
        items: items.map((i) => ({
          productoId: i.productoId, codigo: i.codigo, descripcion: i.descripcion,
          precio: i.precio, costo: i.costo, cantidad: i.cantidad, importe: i.importe,
        })),
        total, ganancia, cambio, impuesto, cajero: window.__cajero?.nombre || "",
        metodo: pago.metodo, medio: pago.medio, referencia: pago.referencia, recibido: pago.recibido,
        clienteId: cliente?.id || "", clienteNombre: cliente?.nombre || "",
        origen: "pc", cajero: window.__cajero?.nombre || "", dia, fechaTexto: fechaHoraTexto(), creado: serverTimestamp(),
      });

      if (clienteRef) tx.update(clienteRef, { saldo: saldoAnt + total });

      for (const { ref, ex, it } of leidos) {
        tx.update(ref, { existencia: ex - it.cantidad });
        tx.set(doc(collection(db, "movimientos")), {
          productoId: it.productoId, tipo: "venta", cantidad: it.cantidad, sentido: "−",
          existenciaAnterior: ex, existenciaResultante: ex - it.cantidad,
          precioVenta: it.precio, costoPromedio: it.costo,
          motivo: `Venta #${ventaId.slice(0, 6)}`, dia, fecha: serverTimestamp(), fechaTexto: fechaHoraTexto(),
        });
      }
    });

    const venta = { id: ventaId, total, cambio, metodo: pago.metodo, medio: pago.medio, referencia: pago.referencia, dia, items };
    // Respaldo local en la PC (Documentos\mitienda-respaldos\AAAA-MM-DD).
    await window.mitienda?.guardarRespaldo?.(`venta-${ventaId}.json`, { ...venta, fechaTexto: fechaHoraTexto() });
    return venta;
  }
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
