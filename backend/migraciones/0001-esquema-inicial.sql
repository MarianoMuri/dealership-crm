-- Línea base: el esquema completo al cierre del Sprint 6 (generado con pg_dump --schema-only).
-- No se edita: los cambios nuevos van en migraciones posteriores.
-- Incluye el trigger que hace inalterable el historial (auditoria y eventos).

CREATE TYPE public.enum_cambios_precio_estado AS ENUM (
    'aplicado',
    'pendiente',
    'rechazado'
);

CREATE TYPE public.enum_cambios_precio_tipo AS ENUM (
    '0km',
    'usado'
);

CREATE TYPE public.enum_clientes_estado AS ENUM (
    'Lead nuevo',
    'En seguimiento',
    'Próximo a vender',
    'Venta informada',
    'Reservado',
    'Vendido',
    'Entregado',
    'No compró'
);

CREATE TYPE public.enum_clientes_origen AS ENUM (
    'Salón',
    'WhatsApp',
    'Web',
    'Teléfono',
    'Referido'
);

CREATE TYPE public.enum_descuentos_estado AS ENUM (
    'pendiente',
    'aprobado',
    'rechazado'
);

CREATE TYPE public.enum_eventos_tipo AS ENUM (
    'LLAMADO',
    'WHATSAPP',
    'MAIL',
    'VISITA',
    'GENERAL',
    'SISTEMA'
);

CREATE TYPE public."enum_facturas_docTipo" AS ENUM (
    'CUIT',
    'DNI'
);

CREATE TYPE public.enum_facturas_tipo AS ENUM (
    'A',
    'B'
);

CREATE TYPE public."enum_facturas_unidadTipo" AS ENUM (
    '0km',
    'usado'
);

CREATE TYPE public.enum_financiaciones_estado AS ENUM (
    'Carpeta en armado',
    'Enviada a la entidad',
    'Aprobada',
    'Prenda firmada',
    'Liquidada',
    'Rechazada'
);

CREATE TYPE public.enum_financiaciones_tipo AS ENUM (
    'Crédito prendario',
    'Plan de ahorro',
    'Leasing'
);

CREATE TYPE public.enum_mensajes_wa_direccion AS ENUM (
    'saliente',
    'entrante'
);

CREATE TYPE public.enum_mensajes_wa_estado AS ENUM (
    'pendiente',
    'enviando',
    'enviado',
    'entregado',
    'leido',
    'fallido',
    'recibido'
);

CREATE TYPE public.enum_pagos_concepto AS ENUM (
    'Seña',
    'Saldo',
    'Liquidación de crédito'
);

CREATE TYPE public."enum_pagos_unidadTipo" AS ENUM (
    '0km',
    'usado'
);

CREATE TYPE public.enum_unidades_categoria AS ENUM (
    'Auto',
    'Utilitario'
);

CREATE TYPE public.enum_unidades_estado AS ENUM (
    'Pendiente de recepción',
    'Disponible',
    'Bloqueada',
    'Reservada',
    'Vendida',
    'Entregada'
);

CREATE TYPE public.enum_usados_estado AS ENUM (
    'Pendiente de ingreso',
    'En stock',
    'Bloqueado',
    'Reservado',
    'Vendido'
);

CREATE TYPE public.enum_usados_origen AS ENUM (
    'Compra directa',
    'Parte de pago',
    'Consignación'
);

CREATE TYPE public.enum_usados_titular08 AS ENUM (
    'Concesionaria',
    'Otro (tercero)',
    'Sin 08 todavía'
);

CREATE TYPE public.enum_usuarios_rol AS ENUM (
    'duenio',
    'gerente',
    'admin',
    'recepcion',
    'vendedor',
    'caja',
    'usados'
);

CREATE FUNCTION public.historial_inalterable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN RAISE EXCEPTION 'El historial no se puede modificar ni borrar'; END; $$;

CREATE TABLE public.alertas (
    id integer NOT NULL,
    tipo character varying(255) NOT NULL,
    detalle text,
    resuelta boolean DEFAULT false,
    "resueltaPor" character varying(255),
    resolucion text,
    "resueltaEn" timestamp with time zone,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL
);

CREATE SEQUENCE public.alertas_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.alertas_id_seq OWNED BY public.alertas.id;

CREATE TABLE public.auditoria (
    id integer NOT NULL,
    usuario character varying(255) NOT NULL,
    area character varying(255) NOT NULL,
    accion character varying(255) NOT NULL,
    detalle text,
    "createdAt" timestamp with time zone NOT NULL
);

CREATE SEQUENCE public.auditoria_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.auditoria_id_seq OWNED BY public.auditoria.id;

CREATE TABLE public.cambios_precio (
    id integer NOT NULL,
    tipo public.enum_cambios_precio_tipo NOT NULL,
    "unidadId" integer NOT NULL,
    de numeric(15,2),
    a numeric(15,2) NOT NULL,
    motivo character varying(255) NOT NULL,
    estado public.enum_cambios_precio_estado NOT NULL,
    "pedidoPor" character varying(255) NOT NULL,
    "resueltoPor" character varying(255),
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL
);

CREATE SEQUENCE public.cambios_precio_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.cambios_precio_id_seq OWNED BY public.cambios_precio.id;

CREATE TABLE public.clientes (
    id integer NOT NULL,
    nombre character varying(255) NOT NULL,
    telefono character varying(255) NOT NULL,
    "telefonoNormalizado" character varying(20),
    email character varying(255),
    origen public.enum_clientes_origen DEFAULT 'Salón'::public.enum_clientes_origen NOT NULL,
    interes character varying(255),
    "tieneUsado" boolean DEFAULT false NOT NULL,
    "usadoPatente" character varying(12),
    "usadoModelo" character varying(255),
    estado public.enum_clientes_estado DEFAULT 'Lead nuevo'::public.enum_clientes_estado NOT NULL,
    "motivoNoCompra" character varying(255),
    "asignadoEn" timestamp with time zone,
    "primerContactoEn" timestamp with time zone,
    "proximoContacto" timestamp with time zone,
    "proximaAccion" character varying(255),
    "cargadoPor" character varying(255),
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "vendedorId" integer
);

CREATE SEQUENCE public.clientes_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.clientes_id_seq OWNED BY public.clientes.id;

CREATE TABLE public.configuracion (
    clave character varying(40) NOT NULL,
    valor character varying(255) NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL
);

CREATE TABLE public.descuentos (
    id integer NOT NULL,
    monto numeric(15,2) NOT NULL,
    motivo character varying(255) NOT NULL,
    estado public.enum_descuentos_estado DEFAULT 'pendiente'::public.enum_descuentos_estado NOT NULL,
    "pedidoPor" character varying(255) NOT NULL,
    "resueltoPor" character varying(255),
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "clienteId" integer NOT NULL
);

CREATE SEQUENCE public.descuentos_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.descuentos_id_seq OWNED BY public.descuentos.id;

CREATE TABLE public.documentos (
    id integer NOT NULL,
    clave character varying(30) NOT NULL,
    completo boolean DEFAULT false NOT NULL,
    valor character varying(255),
    "actualizadoPor" character varying(255) NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "clienteId" integer NOT NULL
);

CREATE SEQUENCE public.documentos_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.documentos_id_seq OWNED BY public.documentos.id;

CREATE TABLE public.eventos (
    id integer NOT NULL,
    tipo public.enum_eventos_tipo NOT NULL,
    detalle text NOT NULL,
    autor character varying(255) NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "clienteId" integer NOT NULL
);

CREATE SEQUENCE public.eventos_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.eventos_id_seq OWNED BY public.eventos.id;

CREATE TABLE public.facturas (
    id integer NOT NULL,
    tipo public.enum_facturas_tipo NOT NULL,
    "puntoVenta" integer NOT NULL,
    numero integer NOT NULL,
    "condicionIva" character varying(255) NOT NULL,
    "docTipo" public."enum_facturas_docTipo" NOT NULL,
    "docNro" character varying(11) NOT NULL,
    "unidadTipo" public."enum_facturas_unidadTipo" NOT NULL,
    "unidadId" integer NOT NULL,
    detalle character varying(255) NOT NULL,
    neto numeric(15,2) NOT NULL,
    alicuota numeric(5,2) NOT NULL,
    iva numeric(15,2) NOT NULL,
    total numeric(15,2) NOT NULL,
    cae character varying(14) NOT NULL,
    "caeVencimiento" date NOT NULL,
    proveedor character varying(20) NOT NULL,
    "vendedorId" integer,
    "comisionPct" numeric(5,2),
    "emitidaPor" character varying(255) NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "clienteId" integer NOT NULL
);

CREATE SEQUENCE public.facturas_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.facturas_id_seq OWNED BY public.facturas.id;

CREATE TABLE public.financiaciones (
    id integer NOT NULL,
    tipo public.enum_financiaciones_tipo NOT NULL,
    entidad character varying(255) NOT NULL,
    monto numeric(15,2) NOT NULL,
    cuotas integer NOT NULL,
    estado public.enum_financiaciones_estado DEFAULT 'Carpeta en armado'::public.enum_financiaciones_estado NOT NULL,
    "pedidoPor" character varying(255) NOT NULL,
    "pagoId" integer,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "clienteId" integer NOT NULL
);

CREATE SEQUENCE public.financiaciones_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.financiaciones_id_seq OWNED BY public.financiaciones.id;

CREATE TABLE public.fotos (
    id integer NOT NULL,
    archivo character varying(255) NOT NULL,
    "tipoMime" character varying(20) NOT NULL,
    bytes integer NOT NULL,
    "nombreOriginal" character varying(255),
    "subidaPor" character varying(255) NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "usadoId" integer NOT NULL
);

CREATE SEQUENCE public.fotos_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.fotos_id_seq OWNED BY public.fotos.id;

CREATE TABLE public.gastos (
    id integer NOT NULL,
    concepto character varying(255) NOT NULL,
    monto numeric(15,2) NOT NULL,
    proveedor character varying(255) NOT NULL,
    "cargadoPor" character varying(255) NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "usadoId" integer NOT NULL
);

CREATE SEQUENCE public.gastos_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.gastos_id_seq OWNED BY public.gastos.id;

CREATE TABLE public.invitaciones (
    id integer NOT NULL,
    "tokenHash" character varying(64) NOT NULL,
    expira timestamp with time zone NOT NULL,
    usada boolean DEFAULT false NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "usuarioId" integer NOT NULL
);

CREATE SEQUENCE public.invitaciones_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.invitaciones_id_seq OWNED BY public.invitaciones.id;

CREATE TABLE public.mensajes_wa (
    id integer NOT NULL,
    direccion public.enum_mensajes_wa_direccion DEFAULT 'saliente'::public.enum_mensajes_wa_direccion NOT NULL,
    plantilla character varying(255),
    telefono character varying(255) NOT NULL,
    parametros json,
    texto text,
    estado public.enum_mensajes_wa_estado DEFAULT 'pendiente'::public.enum_mensajes_wa_estado NOT NULL,
    "waId" character varying(255),
    intentos integer DEFAULT 0,
    "proximoIntento" timestamp with time zone,
    error text,
    "enviadoEn" timestamp with time zone,
    "entregadoEn" timestamp with time zone,
    "leidoEn" timestamp with time zone,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "clienteId" integer,
    "pagoId" integer
);

CREATE SEQUENCE public.mensajes_wa_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.mensajes_wa_id_seq OWNED BY public.mensajes_wa.id;

CREATE TABLE public.pagos (
    id integer NOT NULL,
    recibo character varying(255) NOT NULL,
    concepto public.enum_pagos_concepto NOT NULL,
    monto numeric(15,2) NOT NULL,
    medio character varying(255) NOT NULL,
    unidad character varying(255) NOT NULL,
    "unidadTipo" public."enum_pagos_unidadTipo",
    "unidadId" integer,
    pagador character varying(255),
    "pagaTercero" boolean DEFAULT false,
    "registradoPor" character varying(255) NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "clienteId" integer NOT NULL
);

CREATE SEQUENCE public.pagos_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.pagos_id_seq OWNED BY public.pagos.id;

CREATE TABLE public.sesiones (
    id integer NOT NULL,
    "tokenHash" character varying(64) NOT NULL,
    familia character varying(36) NOT NULL,
    expira timestamp with time zone NOT NULL,
    revocada boolean DEFAULT false NOT NULL,
    ip character varying(255),
    "userAgent" character varying(300),
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "usuarioId" integer NOT NULL
);

CREATE SEQUENCE public.sesiones_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.sesiones_id_seq OWNED BY public.sesiones.id;

CREATE TABLE public.unidades (
    id integer NOT NULL,
    vin character varying(17) NOT NULL,
    motor character varying(255) NOT NULL,
    modelo character varying(255) NOT NULL,
    version character varying(255),
    categoria public.enum_unidades_categoria DEFAULT 'Auto'::public.enum_unidades_categoria NOT NULL,
    color character varying(255) NOT NULL,
    anio integer,
    costo numeric(15,2),
    precio numeric(15,2) NOT NULL,
    estado public.enum_unidades_estado DEFAULT 'Pendiente de recepción'::public.enum_unidades_estado NOT NULL,
    "estadoPrevio" character varying(255),
    "motivoBloqueo" character varying(255),
    "recibidaEn" timestamp with time zone,
    recepcion json,
    "reservadaEn" timestamp with time zone,
    "cargadaPor" character varying(255),
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "compradorId" integer
);

CREATE SEQUENCE public.unidades_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.unidades_id_seq OWNED BY public.unidades.id;

CREATE TABLE public.usados (
    id integer NOT NULL,
    patente character varying(12) NOT NULL,
    modelo character varying(255) NOT NULL,
    anio integer NOT NULL,
    km integer,
    color character varying(255),
    costo numeric(15,2) NOT NULL,
    mercado numeric(15,2) NOT NULL,
    precio numeric(15,2),
    titular08 public.enum_usados_titular08 DEFAULT 'Sin 08 todavía'::public.enum_usados_titular08 NOT NULL,
    "titularNombre" character varying(255),
    origen public.enum_usados_origen DEFAULT 'Compra directa'::public.enum_usados_origen NOT NULL,
    fotos integer DEFAULT 0 NOT NULL,
    estado public.enum_usados_estado DEFAULT 'Pendiente de ingreso'::public.enum_usados_estado NOT NULL,
    "estadoPrevio" character varying(255),
    "motivoBloqueo" character varying(255),
    "ingresoEn" timestamp with time zone,
    comprador character varying(255),
    "reservadoEn" timestamp with time zone,
    "precioVenta" numeric(15,2),
    "vendidoEn" timestamp with time zone,
    "cargadoPor" character varying(255),
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "clienteId" integer,
    "compradorId" integer
);

CREATE SEQUENCE public.usados_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.usados_id_seq OWNED BY public.usados.id;

CREATE TABLE public.usuarios (
    id integer NOT NULL,
    nombre character varying(255) NOT NULL,
    email character varying(255) NOT NULL,
    rol public.enum_usuarios_rol NOT NULL,
    activo boolean DEFAULT true NOT NULL,
    "claveHash" character varying(255),
    "intentosFallidos" integer DEFAULT 0 NOT NULL,
    "bloqueadoHasta" timestamp with time zone,
    "ultimoIngreso" timestamp with time zone,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL
);

CREATE SEQUENCE public.usuarios_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.usuarios_id_seq OWNED BY public.usuarios.id;

ALTER TABLE ONLY public.alertas ALTER COLUMN id SET DEFAULT nextval('public.alertas_id_seq'::regclass);

ALTER TABLE ONLY public.auditoria ALTER COLUMN id SET DEFAULT nextval('public.auditoria_id_seq'::regclass);

ALTER TABLE ONLY public.cambios_precio ALTER COLUMN id SET DEFAULT nextval('public.cambios_precio_id_seq'::regclass);

ALTER TABLE ONLY public.clientes ALTER COLUMN id SET DEFAULT nextval('public.clientes_id_seq'::regclass);

ALTER TABLE ONLY public.descuentos ALTER COLUMN id SET DEFAULT nextval('public.descuentos_id_seq'::regclass);

ALTER TABLE ONLY public.documentos ALTER COLUMN id SET DEFAULT nextval('public.documentos_id_seq'::regclass);

ALTER TABLE ONLY public.eventos ALTER COLUMN id SET DEFAULT nextval('public.eventos_id_seq'::regclass);

ALTER TABLE ONLY public.facturas ALTER COLUMN id SET DEFAULT nextval('public.facturas_id_seq'::regclass);

ALTER TABLE ONLY public.financiaciones ALTER COLUMN id SET DEFAULT nextval('public.financiaciones_id_seq'::regclass);

ALTER TABLE ONLY public.fotos ALTER COLUMN id SET DEFAULT nextval('public.fotos_id_seq'::regclass);

ALTER TABLE ONLY public.gastos ALTER COLUMN id SET DEFAULT nextval('public.gastos_id_seq'::regclass);

ALTER TABLE ONLY public.invitaciones ALTER COLUMN id SET DEFAULT nextval('public.invitaciones_id_seq'::regclass);

ALTER TABLE ONLY public.mensajes_wa ALTER COLUMN id SET DEFAULT nextval('public.mensajes_wa_id_seq'::regclass);

ALTER TABLE ONLY public.pagos ALTER COLUMN id SET DEFAULT nextval('public.pagos_id_seq'::regclass);

ALTER TABLE ONLY public.sesiones ALTER COLUMN id SET DEFAULT nextval('public.sesiones_id_seq'::regclass);

ALTER TABLE ONLY public.unidades ALTER COLUMN id SET DEFAULT nextval('public.unidades_id_seq'::regclass);

ALTER TABLE ONLY public.usados ALTER COLUMN id SET DEFAULT nextval('public.usados_id_seq'::regclass);

ALTER TABLE ONLY public.usuarios ALTER COLUMN id SET DEFAULT nextval('public.usuarios_id_seq'::regclass);

ALTER TABLE ONLY public.alertas
    ADD CONSTRAINT alertas_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.auditoria
    ADD CONSTRAINT auditoria_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.cambios_precio
    ADD CONSTRAINT cambios_precio_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.clientes
    ADD CONSTRAINT clientes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.configuracion
    ADD CONSTRAINT configuracion_pkey PRIMARY KEY (clave);

ALTER TABLE ONLY public.descuentos
    ADD CONSTRAINT descuentos_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.documentos
    ADD CONSTRAINT documentos_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.eventos
    ADD CONSTRAINT eventos_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.facturas
    ADD CONSTRAINT facturas_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.financiaciones
    ADD CONSTRAINT financiaciones_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.fotos
    ADD CONSTRAINT fotos_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.gastos
    ADD CONSTRAINT gastos_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.invitaciones
    ADD CONSTRAINT invitaciones_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.invitaciones
    ADD CONSTRAINT "invitaciones_tokenHash_key" UNIQUE ("tokenHash");

ALTER TABLE ONLY public.mensajes_wa
    ADD CONSTRAINT mensajes_wa_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.mensajes_wa
    ADD CONSTRAINT "mensajes_wa_waId_key" UNIQUE ("waId");

ALTER TABLE ONLY public.pagos
    ADD CONSTRAINT pagos_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.pagos
    ADD CONSTRAINT pagos_recibo_key UNIQUE (recibo);

ALTER TABLE ONLY public.sesiones
    ADD CONSTRAINT sesiones_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sesiones
    ADD CONSTRAINT "sesiones_tokenHash_key" UNIQUE ("tokenHash");

ALTER TABLE ONLY public.unidades
    ADD CONSTRAINT unidades_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.unidades
    ADD CONSTRAINT unidades_vin_key UNIQUE (vin);

ALTER TABLE ONLY public.usados
    ADD CONSTRAINT usados_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.usuarios
    ADD CONSTRAINT usuarios_email_key UNIQUE (email);

ALTER TABLE ONLY public.usuarios
    ADD CONSTRAINT usuarios_pkey PRIMARY KEY (id);

CREATE INDEX cambios_precio_tipo_unidad_id ON public.cambios_precio USING btree (tipo, "unidadId");

CREATE INDEX clientes_telefono_normalizado ON public.clientes USING btree ("telefonoNormalizado");

CREATE INDEX clientes_vendedor_id_estado ON public.clientes USING btree ("vendedorId", estado);

CREATE UNIQUE INDEX documentos_cliente_id_clave ON public.documentos USING btree ("clienteId", clave);

CREATE UNIQUE INDEX facturas_tipo_punto_venta_numero ON public.facturas USING btree (tipo, "puntoVenta", numero);

CREATE UNIQUE INDEX facturas_unidad_tipo_unidad_id ON public.facturas USING btree ("unidadTipo", "unidadId");

CREATE UNIQUE INDEX mensajes_wa_pago_id_plantilla ON public.mensajes_wa USING btree ("pagoId", plantilla);

CREATE INDEX sesiones_familia ON public.sesiones USING btree (familia);

CREATE INDEX usados_patente ON public.usados USING btree (patente);

CREATE TRIGGER auditoria_inalterable BEFORE DELETE OR UPDATE ON public.auditoria FOR EACH ROW EXECUTE FUNCTION public.historial_inalterable();

CREATE TRIGGER eventos_inalterable BEFORE DELETE OR UPDATE ON public.eventos FOR EACH ROW EXECUTE FUNCTION public.historial_inalterable();

ALTER TABLE ONLY public.clientes
    ADD CONSTRAINT "clientes_vendedorId_fkey" FOREIGN KEY ("vendedorId") REFERENCES public.usuarios(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.descuentos
    ADD CONSTRAINT "descuentos_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES public.clientes(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.documentos
    ADD CONSTRAINT "documentos_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES public.clientes(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.eventos
    ADD CONSTRAINT "eventos_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES public.clientes(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.facturas
    ADD CONSTRAINT "facturas_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES public.clientes(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.financiaciones
    ADD CONSTRAINT "financiaciones_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES public.clientes(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.fotos
    ADD CONSTRAINT "fotos_usadoId_fkey" FOREIGN KEY ("usadoId") REFERENCES public.usados(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.gastos
    ADD CONSTRAINT "gastos_usadoId_fkey" FOREIGN KEY ("usadoId") REFERENCES public.usados(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.invitaciones
    ADD CONSTRAINT "invitaciones_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES public.usuarios(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.mensajes_wa
    ADD CONSTRAINT "mensajes_wa_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES public.clientes(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.mensajes_wa
    ADD CONSTRAINT "mensajes_wa_pagoId_fkey" FOREIGN KEY ("pagoId") REFERENCES public.pagos(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.pagos
    ADD CONSTRAINT "pagos_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES public.clientes(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.sesiones
    ADD CONSTRAINT "sesiones_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES public.usuarios(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.unidades
    ADD CONSTRAINT "unidades_compradorId_fkey" FOREIGN KEY ("compradorId") REFERENCES public.clientes(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.usados
    ADD CONSTRAINT "usados_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES public.clientes(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.usados
    ADD CONSTRAINT "usados_compradorId_fkey" FOREIGN KEY ("compradorId") REFERENCES public.clientes(id) ON UPDATE CASCADE ON DELETE SET NULL;
