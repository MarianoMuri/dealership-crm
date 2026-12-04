// Las fechas se guardan en UTC; "hoy", "atrasado" y "próximos días" se calculan en hora argentina.
const ZONA = process.env.ZONA_HORARIA || 'America/Argentina/Buenos_Aires';

const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' });

/** "YYYY-MM-DD" del día en Argentina para una fecha dada. */
const diaLocal = (d = new Date()) => fmt.format(new Date(d));

module.exports = { ZONA, diaLocal };
