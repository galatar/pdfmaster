import type { PiiCategory } from '../types';

export interface TextMatchSpan {
  category: PiiCategory;
  text: string;
  start: number;
  end: number;
}

export const PII_CATEGORY_LABELS: Record<PiiCategory, string> = {
  dni: 'DNI / NIE',
  email: 'Email',
  phone: 'Teléfono',
  iban: 'IBAN',
  card: 'Tarjeta',
  name: 'Nombre de persona',
  address: 'Dirección postal',
  custom: 'Término propio',
};

const DNI_LETTERS = 'TRWAGMYFPDXBNJZSQVHLCKE';

/** Valida DNI (8 dígitos + letra) o NIE (X/Y/Z + 7 dígitos + letra) con su letra de control. */
export function isValidDniOrNie(raw: string): boolean {
  const clean = raw.replace(/[\s.\-]/g, '').toUpperCase();
  const nie = clean.match(/^([XYZ])(\d{7})([A-Z])$/);
  if (nie) {
    const prefix = String('XYZ'.indexOf(nie[1]));
    const num = parseInt(prefix + nie[2], 10);
    return DNI_LETTERS[num % 23] === nie[3];
  }
  const dni = clean.match(/^(\d{8})([A-Z])$/);
  if (dni) {
    const num = parseInt(dni[1], 10);
    return DNI_LETTERS[num % 23] === dni[2];
  }
  return false;
}

/** Valida un IBAN según ISO 13616 (módulo 97 === 1) y longitud por país si es conocida. */
export function isValidIban(raw: string): boolean {
  const clean = raw.replace(/[\s\-]/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(clean)) return false;
  if (clean.length < 15 || clean.length > 34) return false;

  const knownLengths: Record<string, number> = {
    ES: 24, FR: 27, DE: 22, IT: 27, PT: 25, GB: 22, NL: 18, BE: 16,
    AD: 24, CH: 21, AT: 20, IE: 22, LU: 20,
  };
  const country = clean.slice(0, 2);
  if (knownLengths[country] && clean.length !== knownLengths[country]) return false;

  const rearranged = clean.slice(4) + clean.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const code = ch.charCodeAt(0);
    const digits =
      code >= 65 && code <= 90 ? String(code - 55) : ch;
    for (const d of digits) {
      remainder = (remainder * 10 + (d.charCodeAt(0) - 48)) % 97;
    }
  }
  return remainder === 1;
}

/** Algoritmo de Luhn para tarjetas de crédito/débito (13–19 dígitos). */
export function isValidCard(raw: string): boolean {
  const digits = raw.replace(/[\s.\-]/g, '');
  if (!/^\d{13,19}$/.test(digits)) return false;
  if (/^(\d)\1+$/.test(digits)) return false;

  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

/**
 * Normaliza texto eliminando tildes y pasando a minúsculas manteniendo un mapa exacto
 * de índices al texto original (incluso con ligaduras o caracteres que cambian de longitud).
 */
export function buildNormalizedIndex(text: string): {
  normalized: string;
  startMap: number[];
  endMap: number[];
} {
  let normalized = '';
  const startMap: number[] = [];
  const endMap: number[] = [];

  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    const nextIndex = i + ch.length;
    let norm = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (norm === 'ß') norm = 'ss';
    else if (norm === 'æ') norm = 'ae';
    else if (norm === 'œ') norm = 'oe';
    else if (norm === 'ł') norm = 'l';

    for (let k = 0; k < norm.length; k++) {
      normalized += norm[k];
      startMap.push(i);
      endMap.push(nextIndex);
    }
    i = nextIndex;
  }
  return { normalized, startMap, endMap };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function overlaps(start: number, end: number, claimed: Array<[number, number]>): boolean {
  for (const [cs, ce] of claimed) {
    if (start < ce && end > cs) return true;
  }
  return false;
}

export interface DetectOptions {
  customTerms?: string[];
  wholeWordCustom?: boolean;
  categories?: PiiCategory[];
  /** En texto OCR tolera errores de un dígito/letra en DNI o IBAN conservando su formato estricto. */
  relaxedValidation?: boolean;
  /** Contadores opcionales de las heurísticas de nombres y direcciones (para avisar de baja confianza). */
  stats?: HeuristicStats;
}

/**
 * --- Heurísticas locales de nombres de persona y direcciones postales ---
 * No hay modelo ni descarga: se combinan diccionarios de nombres y apellidos frecuentes
 * en español, la estructura de los datos (2–4 palabras capitalizadas) y el contexto
 * (etiquetas como «Titular:», «Calle», «C.P.»). Al ser heurísticas, la interfaz las
 * presenta siempre como propuestas que el usuario revisa antes de censurar.
 */

/** Nombres de pila frecuentes en español (sin tildes, minúsculas, sin «ñ»). */
const GIVEN_NAMES = new Set<string>(
    'aaron abel abigail abraham adela adelaida adolfo adrian adriana agueda agustin aida aina aire aitor alba albert alberto aleix alejandra alejandro alesander alex alexandra alexandru alfonso alfredo ali alicia alisson alonso alvaro amador amalia amanda amaya amel amelia amparo ana anabel anastasia andrea andres angel angela angelica angeles anibal anna anton antonia antonio anuncia araceli arancha arantxa arantzazu arcelia argen ariadna ariel arnaldo arturo ascension asier assia aurea aurelia aurora axel aya azahara azucena beatriz begona belen benedicto benito benjamin bernardo bianca blanca blas borja braulio brenda bruno candela candido carla carlos carme carmen carolina casimiro catalina cayo celia cesar chema chloe cinta clara claudia clemente concepcion consolacion constanza cristian cristina cristobal cynthia dan daniel daniela dario david diana diego dimitri dolores domingo domingos duarte duna edgar edison eduardo elena elias elif elisa elisabeth eloy elsa elvira emilia emilio emma enmanuel enrique eo eric erica erik erna ernesto esperanza esteban estefania estela ester esther eugenio eugenia eva evelyn fabian fabiola fatima faustino federico felipe felix fernando filomena florencio florencia florinda frida frandcisco gabriel gabriela gema genoveva georgina gerard gerardo german gisela gloria gonzalo graciela gregorio guadalupe guillermo gustavo hamza haitam hectar hector helena helio henar henry herman hugo humberto ibai iban ignacio igor iker imanol ines inmaculada irene iris iria isabel isaac isidoro isidro ismael ivan jacobo jaime javier jennifer jessica jesus joaquin joel jokin jon jorge josafat jose josefa josefina josep juan juana julia julian julieta julio karim kurt laia laura leandro leo leon leonardo leonor leticia lidia loren lorenzo lorena lourdes lucas lucia luciano luis luisa luka luna luz macarena magdalena maialen manuel manuela marc marcelo marco margarita maria mariano maribel mariluz mario marisol marlen marcos martha martin martina mateo matias mauricio maxi maximiliano mehdi mercedes merche michael miguel mihaela miranda miriam modesta mohamed mohammed monica montserrat muhsin muyayad nadia nahikari naiara narciso natalia nataly nathan natividad nerea nicolas nicol nieves noa noelia noemi nuria octavio olga oliver oscar pablo paola patricia patricio paula paulino pedro pilar piedad pablo rafael raimundo raquel raul rebecca regina remedios reyes ricardo rita robert roberto rocio rodrigo roger roman rosa rosalia rosario rosendo ruben rufino ruth sabina santiago sara saul sebastian sergio silvia simon sofia soledad sonia susana tamara tania tarek tania teo teresa tomas ubaldo unai uriel valentin valeria vanesa vanessa vicenta vicente victor victoria violeta virginia wenceslao wendy xavier xiomara yago yasmina yolanda yoselin yusra zaida zamira zaira zoe'.split(
      ' ',
    ),
);

/** Apellidos frecuentes en España (sin tildes, minúsculas, sin «ñ»). */
const SURNAMES = new Set<string>(
    'abascal abad abadia abellan acero acosta acuna adan adrian agudo aguado aguilar aguilera aguirre alarcon alba albarran alberdi alberdi alcala alcaraz alcaide alcantara alcazar aldana alegre alejandro aleman alfaro alfonzo aliseda almagro almansa almeida almonacid almusa alomar alonso alvarado alvarez alvarez amador amaya ameneiro amezaga amigo amores ana andrade andres anguita angulo anton antona aparicio apesteguia aranda araujo araya arce arco arcos arellano arevalo arguelles arias aristizabal armada arnal arnaiz arnao arque arrabal arranz arrese arriaga arribas arrieta arrojo arroyo arteaga arteta artigas asensio asenjo asuncion astudillo atienza avila ayala ayuso aznar azcona baeza bailon ballester balle balsera baltanas banegas barahona barbera barba bardaji barcelo baron barquero barrera barreto barrio barrios barroso bartolome barbero bascon bascones bautista beato becerra bedoya belda beltran benavente benavides benitez benito becerro bermejo bernabe bernal berrocal berrio betancor betancourt beza bilbao blanca blanch blanco blanes blesa bocanegra boix bola bolanos bolea bonilla borja boro borras bosh bote botella bravo brenes briz brizuela brunet bueno caballero cabello cabezas cabrera cabrero caceres caldera calderon calle calleja calvo calzada camarasa camarero campillo campoy campos canal canalejas canales cano cantero canovas canto cantos caamano capdevila carbajo carbonell carbonero cardenas cardeña cardona carmona caro carrasco carretero carrillo carrion carrizosa carvajal casado casal casals casanova casas casasnovas cascon casero castaneyra castell castro castillo castrillo casillas casillas casuso catena cavada cazalla ceballos cebrian cecilia cediel celdran celaya cerezo cervantes cervantes cid cimadevila cintado cisneros cobo cocero codina coello cofrades colas colino collado coloma colon colmenero corbalan cordero cordoba cornejo corona coronado corral corrales corredor correa corte cortes cortina cosano costa costa crespo cristobal cruz cuadra cuadrado cuadros cuenca cuervo cuesta cueto cuevas curiel damaso daza delgado delatorre diaz diego dominguez donoso dorado duarte duenas duque duran duro echarri echevarria echeverria egido elias encalada encinas enrique escamilla escobar escobedo escriche escudero esparza espada espana esparza espin espinar espinel espinosa espinosa esplugues esquivel esteve estevez estrada estrella etxebarria eusebio egea fajardo falcon falla fanjul felipe feliu feo feijoo ferna fernandes fernandez ferrandez ferrer ferreiro ferreira ferreiro ferriz fierro figueras fiol flores florian font fontanals fonte fornes foronda fraguas franch francisco franco frias fuente fuentes fuertes fulgencio fumado gadea gaitan galan galarza galceran galera gallego gallardo gallegos galindo gallo galvez gamallo gamboa gandia gandul gaona garay garcia garde garduno garrido garces garma garre garrido garriga garzon gasco gascon gasull gavilan gavira gay gayan genealogia gila gil gili gimenez giner gines girona godoy gomez gonad gonga gongora gonzalez goñi gordillo gordo gordaliza gracia grajales grao granados granda grande gregorio greco gual guanche guardado guardia guardiola guasch guerra guerrero guillen guillamon guillot guirao guitart guiterrez gutierrez guzman hermanez hernandez hernan hernanadez herrando herrera herrero herrero hervias hidalgo higuera higueras higueruela hinojosa hipola hoyos hoz huerta huertas hueso huelamo hurtado igual iglesias iglesias illan illana infante iniesta inocencio iranzo iribarne irigoyen iriondo isabel isasi isidro izarra izagirre izquierdo jabardo jaen jara jaramillo jareno jauregui javaloyes jerez jimenez jodar jordan jorge jose joven joya juan juanola juderias jurado justo lacalle lacruz ladero lafuente lagares laguna lama lamela lamas landa landete lantigua lanza lara lardizabal largo larrauri larrea lasa lasarte lasierra laso lastra latorre laura laureda lazo leal lebrero leal leon leonardo leonor letona leyva lezaun lezcano lima linaza linares liste lizana lizaur llado llamas llanos llarena lledo llinares llorens llorente lloret lluch lluesma lobato lobera lodosa logrono lomas lombao lomba lopes lopez lorenzo lozano lucas lucena lucio lugo luque macia machin macho madorran madrazo madrid madrigal macias maestre magan magdaleno magro mahiques mainar majuelo maldonado mallol mallorca mancebo manchado mancilla mancebo manda manero mangas manjon manrique mansilla manso mantilla manuel manzanares manzano maqueda marcos marco margalef maria marin marinas mariño marques marquez marti martin martin martinez martorell marzal mas masia masso masot matas mateo mateu matilla mato maya mayoral mayordomo mayor maza mazariegos mazas mazo mediavilla medel mediano medina mejias mejia melchor melendo melero melian melo melon mendez mendieta mendiola mendizabal mena mendoza menendez meneses mengibar menoyo merida merino merlo mesa meseguer mesas mestres metola mielgo miguel miguelez mijares milla milla millan millas millares mimbela mina minaya minero miota mira miralles miras miron misa miñana mocholi modrego mohamed mohedano mojarro molas molina molinero moliner molla molleja mon real moncada mondejar moneo monfort monje monreal monroy montagud montane montaner montavez monteagudo montejo montenegro montero montes montesinos montiel montilla montoliu montoro montoya montserrat montull monzon mora morais mora morales moral moral moral moraleda morales moran morato morcillo moreno morente morera moriana morillas morillo moro morote moruno mosa moya moyano mozo muela muino mula muniz munoz muro murcia muriel murillo muruais musoles nava navarro naranjo navares navas naya nicolas nieto nieva nieves nogales noguera nogueras nogues nogueira nolasco noriega novoa nueva nunez nunez obregon ocampo ocana ochoa olalla olano olarte oliva olivar olivares oliver olivera olivares olmedo olmeda olmo olmos olona olveira oltra oller onate onieva ordoñez orduna orellana orihuela orive oropesa ortega orti ortiz orozco orrego ortuño ortega osca osorio osuna otero oto otxoa oviedo oyola oña pablo pacheco pacho padilla padron paez pagaegui page palacin palacio palacio palacios palau palazon palencia pallares pallas palma palomar palomares palomero palomo pampin panadero pandos pando paniagua pantoja paños paradela paramo paredes paris parra parraga parrilla partal pascual pastor pastrana paterna patino paton paya payan paz pedrajas pedraza pedregosa pedrero pedrosa pedro pedrosa peguero pelaez pellicer pellon pena penades penas pendas peña peñalver peñaranda peñarrubia peñuela pera peral perales peralvarez peralta peral perdomo perea pereda pereira perez perez peris perlines perona perpiñan perez pertegas pesquera petinal pezzi pico pidal pineda pinar pino pinos pinta pinto piquer pita pizarro pla plana planas planells pla plasencia plaza plazoleta pleite pliego poblador pocero pons pol pola polanco pomer poo porcel porras portela portell portillo porto portugal posada poveda povedano pozo prado prados prado prados payatos preciado pregigueiro premio presa prieto prieto principe prats prat prado pueyo puente puentes puertas puerto puig pulgar pujalte pujol pujante pulido quejido quevedo quiles quinta quintana quintela quiros quintero quispe rabago raba rafael raigada raimundo rajado ramila ramirez ramon ramos rando ranero rapado raspall ravelo raya real rebordinos recacha recarte recena recio redondo rega regalado regidor reguera reguero regulez reig reina reino reinoso reja rejano relano remesal remiro renteria requena respaldiza revaliente revenga revilla rey reyes reyna riba ribas ribeiro ribes ricarte ricardo rico rincon rio rioboo rioboo rios rioja ripoll risco rivas rivas rivera rivero robayna robelledo robledo robles robres roca rocandio rocha rodal rodela rodeño rodenas rodil rodrigo rodriguez roig rojas rojo rola roldan rollan romaguera roman romero romera romo roman ron roncal rondeño ropero roqueta ros rosado rosales rosario rosell rosete rossello rosua roya rozas rubiales rubio rubira rueda ruedas rufo ruiz rumi rupalo ruperez rus rusinol saavedra saborido sabucedo sacedo sada saenz saez sagardoy saguier sainz salas salado salazar salcedo saldaña salgado salguero salido salido salinero salinas salmeron salom salvador salvatierra salvo sanabria sanchez sancho sande sandomingo sandoval sanjuan sanmartin sanmiguel sanroman sansegundo santero santamaria santana santandreu santaren santelices santiago santidrian santillana santin santiso santo santos sanz saorin sardon saro sarrate sarria sastre sastron saura sauz saavedra saval schmidt secades seco sedano segarra segovia segui segura seijas seijo selles sembrera sempere senent sepulveda sequi serra serradilla serrano serrat sese sierra sesma sese sidro silva simarro simon siñeriz siqueira sobrado sobrino socorro socuellamos solana solano solar soldevila soler soles solis solla solloso solorzano somoza sonia sopeña soqueda soria soriano sorribas sors sostoa sotelo soto sotoca sovero suarez suarez suay suelves suero suja sulleiro sumalla surroca susin tabares tabla taboada tafalla talavera tallada tamames tamarit tamayo tampanillo tarancon tarazona tarrason tarres tarrida tarrio tavares tebar teijeiro tejada tejeda tejero tejido tejero tellez tello temino tena tenorio teodoro teba teixido tejera tejada tellado templado tena tepa teran terol terron teruel tesoro tienda tienza tierra tienza timon tinoco tio tiscar tobar tobias toca toche tojal toldos toldra toledano toledo toll toledo tolosa tomas tome tomiño tono toraño tordera tordesillas tore torella tores toribio torija torio tornero torno toro torralba torralbo torre torrealba torrecilla torregrosa torrente torres torres torrico torrubia tortosa tortajada tosantos toscano tostado toston tovar tovar toba tovar trama trapero traver trelles trigo trigueros trillo trijueque trinidad trigo tristan triana trigo troyano trujillo trujillo tube tuero tugores tul tuñon turrion ubago ubieto ubilla uceta ugarte ugidos ugaz ugena ugia ulacia ulloa ulldemolins umbria unanue unamuno unanua unceta ungria upiegos urabayen urbano urbina urcelay urcola urda urdiain uria uribarri uribe uribes urio urkijo urquia urquiza urrea urrecha urresti urrutia urtiaga uruburu usabiaga usandizaga usanos usero usieto uson usoz ustero usua utor uyarra uceda ucedo ullo umez uzquiano uzuriaga vaca vada valcarcel valdeon valderrama valdes valdivia valdivielso valencia valenciano valentin valenzuela valera valero valiente valino valle vallejo valles vallejo valls valverde vazquez vega vegas velasco velarde velazquez velez vello velo vidal vidales vidania vidart vidondo vieira viera vigara vigario vigil vigo vila vilalta vilana vilardell vilaseca vilches vilella viles villa villacampa villadangos villalba villalobos villalon villalba villamarin villamor villanueva villar villarejo villarroel villaseca villatoro villaverde villen villena villeta villodres vives vivanco vivas vivero vizcaino vizcarra yagüe yanez yanez yañez yebra yebenes yebra yelamos yepes yerro yeste yetano yglesias ynzenga yoldi yoldi yubero yugueros yunta yurrita yus zaera zamora zamorano zambrano zamorano zapata zapater zapatero zaragoza zaragozano zarco zafra zarza zarzosa zaton zorrilla zubeldia zubia zubiaurre zubieta zubillaga zubiri zubizarreta zubeldia zubiria zueco zuñiga zurdo zurita zurro zuzuarregui'.split(
      ' ',
    ),
);

/** Palabras que empiezan con mayúscula pero no son nombres propios de persona. */
const NAME_STOPWORDS = new Set<string>(
    'el la los las un una unos unas de del al a en y o e u con por para sin sobre entre desde hasta segun como que que si no se su sus mi mis tu tus nuestro nuestra este esta estos estas ese esa eso aquel aquella otro otra todo toda todos todas cada ningun ninguna algun alguna muchos muchas muy mas menos tan tanto cuanto cuando donde quien quienes cual cuales le les lo me te nos os yo usted ustedes don doña dona señor senor señora senora sr sra srta d dr dra dña dni nie cif nif iban ccc telefono tel movil fax email correo mail web www http https com org net es pdf doc docx jpg png anexo anexos pagina paginas pagina hoja hoja referencia ref exp expediente asunto fecha lugar firmado firmada firma sello cliente proveedor empresa sociedad sl sa slu sll slne cb scp sc s co op ai ud te a c b d f g h j k l m n p q r s t v w x z euro euros eur usd total subtotal iva base importe cantidad precio unitario descripcion observaciones nota notas ejemplo nombre apellidos apellido direccion domicilio calle avenida plaza paseo camino carretera ctra ronda travesia urbanizacion urbanización poligono poligono industrial barrio paraje km numero num n nro piso puerta escalera bloque portal bajo entresuelo principal izquierda derecha cp codigo postal provincia municipio localidad ciudad pueblo pais pais comunidad region estado distrito zona apartado correos buzon buzón tel fax denominacion denominacion denominación razon razon social razon titulo titulo capitulo seccion seccion sección articulo articulo artículo anexo tabla figura grafico grafico gráfico imagen ilustracion ilustracion ilustración nota pie fuente autor autores resumen indice indice índice contenido contenidos pagina mes enero febrero marzo abril mayo junio julio agosto septiembre setiembre octubre noviembre diciembre lunes martes miercoles miércoles jueves viernes sabado sábado domingo primer segunda tercer cuarto quinto sexto septimo séptimo octavo noveno decimo décimo acta acuerdo clausula cláusula clausulas contrato convenio presupuesto factura facturas recibo nomina nómina certificado certificacion consorcio comunidad mancomunidad ayuntamiento ministerio consejeria consejería junta gobierno delegacion delegación subdelegacion subdelegación diputacion diputación administracion administración hacienda tesoreria tesorería seguridad social seg social agencia instituto fundacion fundación asociacion asociación colegio universidad escuela centro hospital clinica clínica oficina sucursal banco caja cooperativa mutua aseguradora abogado abogada notario notaria notaría juez juzgado fiscal defensa procurador medico médico doctora enfermero enfermera profesor profesora alumno alumna director directora gerente administrador administradora apoderado representante responsable titular interesado interesada solicitante beneficiario beneficiaria arrendador arrendatario vendedor comprador empleado empleada trabajador trabajadora proveedor contratista subcontrata'.split(
      ' ',
    ),
);

/** Partículas que pueden ir entre el nombre y los apellidos. */
const NAME_PARTICLES = new Set([
  'de',
  'del',
  'la',
  'las',
  'los',
  'y',
  'san',
  'santa',
  'da',
  'do',
  'dos',
  'das',
  'van',
  'von',
  'di',
  'le',
  'st',
]);

const TITLE_TITLES = 'sr|sra|srta|srta|d|dr|dra|dña|dna|don|doña|dona|prof|lic';

/** Palabra con inicial mayúscula, admitiendo también documentos escritos en mayúsculas. */
const NAME_WORD = String.raw`[A-ZÁÉÍÓÚÜÑ][A-ZÁÉÍÓÚÜÑa-záéíóúüñ]+(?:['’\-][A-ZÁÉÍÓÚÜÑa-záéíóúüñ]+)*`;
const NAME_PARTICLE = String.raw`(?:de|del|la|las|los|y|san|santa|da|do|dos|das|van|von|di|le)`;
/**
 * Partículas que pueden unir palabras de un mismo nombre. Se excluye la «y»: une
 * personas distintas o cabeceras («Anabel y Banana», «Datos y Cifras»), no un nombre.
 */
const NAME_JOINER = String.raw`(?:de|del|la|las|los|san|santa|da|do|dos|das|van|von|di|le)`;
/**
 * Separación entre las palabras de un nombre. Se permiten como máximo tres espacios
 * para no unir columnas distintas de una firma («Antonio Rivera … Lucía Márquez»).
 */
const NAME_SEP = String.raw`[ \t\u00a0]{1,3}`;

/** Ignora palabras que parecen nombre pero son lugares conocidos u otras entidades. */
const NOT_PERSON_PLACES = new Set<string>([
  'madrid', 'barcelona', 'valencia', 'sevilla', 'bilbao', 'malaga', 'granada',
  'zaragoza', 'murcia', 'alicante', 'valladolid', 'vigo', 'gijon', 'coruna',
  'palma', 'toledo', 'salamanca', 'cordoba', 'huelva', 'jaen', 'almeria',
  'cadiz', 'badajoz', 'caceres', 'albacete', 'cuenca', 'guadalajara', 'teruel',
  'logrono', 'pamplona', 'santander', 'oviedo', 'leon', 'burgos', 'soria',
  'segovia', 'avila', 'zamora', 'lugo', 'orense', 'pontevedra', 'ourense',
  'espana', 'españa', 'europa', 'galicia', 'andalucia', 'cantabria', 'aragon',
  'asturias', 'extremadura', 'castilla', 'catalunya', 'cataluna', 'canarias',
  'baleares', 'navarra', 'euskadi', 'murcia', 'rioja', 'mancha',
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
  'septiembre', 'setiembre', 'octubre', 'noviembre', 'diciembre',
  'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo',
  'primavera', 'verano', 'otono', 'invierno', 'navidad', 'semana', 'santa',
  'google', 'apple', 'microsoft', 'amazon', 'telefonica', 'movistar', 'vodafone',
  'orange', 'endesa', 'iberdrola', 'santander', 'bbva', 'caixabank', 'repsol',
  'inditex', 'mercadona', 'carrefour', 'elcorte', 'corte', 'ingles', 'decathlon',
  'betis', 'balompie',
]);

const ROMAN_NUMERALS = new Set([
  'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii', 'xiii', 'xiv', 'xv',
]);

/**
 * Palabras de estructura documental: encabezados, cargos, importes y campos de formulario.
 * Van en mayúscula muy a menudo («DATOS PERSONALES», «Secretaría General») y son la
 * principal fuente de falsos positivos de la heurística de nombres.
 */
const DOC_WORDS = new Set<string>(
  `datos personales general secretaria secretario servicio servicios unidad unidades area areas
  gestion tributaria tributario tributarias tributarios jefatura gerencia departamento departamentos
  direccion subdireccion oficina oficinas anexo anexos apendice indice capitulo apartado seccion
  secciones epigrafe tabla tablas figura figuras grafico graficos imagen imagenes fotografia
  fotografias resumen introduccion conclusion conclusiones bibliografia observaciones instrucciones
  informacion documentacion proteccion privacidad seguridad confidencialidad condiciones
  estipulaciones estipulacion clausula clausulas primera primer segundo segunda tercero tercera
  cuarto cuarta quinto quinta sexto sexta septimo septima octavo octava noveno novena decimo decima
  undecimo undecima duodecimo duodecima parte partes demandante demandada demandado denunciante
  denunciado expediente procedimiento recurso recursos alzada resolucion resoluciones providencia
  auto sentencia demanda informe informes memoria presupuesto propuesta oferta entrega albaran
  pedido liquidacion retribucion salario salarios convenio estatutos reglamento normativa decreto
  circular aviso comunicacion carta localidad provincia municipio firma sello cargo entidad
  entidades organismo organismos consejo consejos delegacion subdelegacion administracion tributos
  tesoreria catastro propiedad mercantil civil penal laboral constitucional europeo europea
  espanol espanola andaluz andaluza autonomo autonoma central nacional regional provincial
  municipal local urbana industrial comercial tecnico tecnica superior adjunto adjunta jefe jefa
  coordinador coordinadora presidente presidenta vicepresidente vocal tesorero tesorera interventor
  letrado letrada magistrado magistrada juez jueza fiscal procurador procuradora graduado graduada
  diplomado diplomada licenciado licenciada ingeniero ingeniera arquitecto arquitecta economista
  psicologo psicologa auxiliar celador conserje operario oficial aprendiz becario becaria
  voluntario voluntaria titular arrendador arrendadora arrendatario arrendataria comprador
  compradora vendedor vendedora prestamo hipoteca nomina nominas retribuciones deducciones
  cotizacion cotizaciones contingencias irpf desempleo formacion horas dias dia meses ejercicio
  periodo plazo vencimiento importe subtotal cuota cuotas interes intereses comision comisiones
  gastos abono saldo referencia concepto descripcion observacion nota notas apellidos denominacion
  domicilio telefono movil correo web pagina real roja`
    .split(/\s+/)
    .filter(Boolean),
);

/** Cabeceras de organismos, empresas y servicios: si preceden a la secuencia, no es una persona. */
const ORG_HEADS = new Set<string>(
  `centro hospital clinica ambulatorio residencia colegio instituto universidad escuela facultad
  departamento ministerio consejeria conselleria secretaria direccion subdireccion gerencia jefatura
  area servicio unidad seccion negociado oficina registro boletin juzgado tribunal audiencia fiscalia
  notaria ayuntamiento diputacion gobierno junta consejo comunidad mancomunidad consorcio fundacion
  asociacion federacion confederacion patronato sindicato partido iglesia parroquia hermandad
  cofradia club grupo banco caja cooperativa mutua aseguradora compania sociedad empresa mercantil
  agencia administracion tesoreria catastro biblioteca museo teatro estadio polideportivo
  instalaciones construcciones reformas promociones inversiones servicios suministros transportes
  distribuciones ingenieria consultoria consultores asesoria gestoria logistica energia
  telecomunicaciones taller almacenes comercial`
    .split(/\s+/)
    .filter(Boolean),
);

/**
 * Sufijos societarios que, justo después de la secuencia, la convierten en una empresa
 * («García S.L.», «Pérez y Asociados S.A.»).
 */
const ORG_TAIL_RE =
  /^[ \t]*,?[ \t]*(?:S\.?[ \t]?L\.?(?:U\.?)?|S\.?[ \t]?A\.?(?:U\.?)?|S\.?[ \t]?C\.?(?:C\.?L\.?)?|S\.?[ \t]?Coop\.?|C\.?[ \t]?B\.?|A\.?[ \t]?I\.?[ \t]?E\.?|SLNE|SCP)(?![a-záéíóúüñ])/i;

function normalizeWord(word: string): string {
  return word
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** Diccionario de vías y tipos de dirección usados para encontrar direcciones. */
const ADDRESS_TYPES = [
  'calle', 'cl', 'c/', 'c.', 'avenida', 'avda', 'av', 'avda.', 'plaza', 'pl', 'pl.', 'paseo', 'pso',
  'camino', 'cno', 'carretera', 'ctra', 'ronda', 'travesia', 'trav', 'urbanizacion', 'urb',
  'poligono', 'pol', 'barrio', 'bo', 'paraje', 'parcela', 'pza', 'carrer', 'rua', 'via', 'vial',
  'glorieta', 'rambla', 'bulevar', 'bulevar', 'pasaje', 'callejon', 'callejón', 'sendero',
  'ferrocarril', 'pasadizo', 'costanilla', 'cuesta', 'subida', 'bajada', 'grupo', 'conjunto',
  'residencial', 'edificio', 'portal', 'apartado', 'apdo', 'correos',
];

const ADDRESS_TYPE_SET = new Set(ADDRESS_TYPES.map(normalizeWord));

const ADDRESS_TYPE_ALT = [
  'Calle', 'Cl', 'C/', 'C\\.', 'Avenida', 'Avda', 'Avda\\.', 'Av', 'Av\\.', 'Plaza', 'Pl', 'Pl\\.',
  'Paseo', 'Pso', 'Camino', 'Cno', 'Carretera', 'Ctra', 'Ronda', 'Travesía', 'Travesia', 'Trav',
  'Urbanización', 'Urbanizacion', 'Urb', 'Polígono', 'Poligono', 'Pol', 'Barrio', 'Bo', 'Paraje',
  'Parcela', 'Pza', 'Carrer', 'Rua', 'Rúa', 'Vía', 'Via', 'Vial', 'Glorieta', 'Rambla', 'Bulevar',
  'Pasaje', 'Callejón', 'Callejon', 'Sendero', 'Costanilla', 'Cuesta', 'Subida', 'Bajada',
  'Grupo', 'Conjunto', 'Residencial', 'Edificio', 'Portal', 'Apartado', 'Apdo',
].join('|');

/** Palabras que no deben formar parte del nombre de la vía aunque vayan en mayúscula. */
const ADDRESS_NAME_STOP = new Set(
    'n numero num nro nº n. piso puerta escalera bloque portal bajo entresuelo principal izquierda derecha cp codigo postal provincia municipio localidad ciudad pais tel telefono movil fax email correo referencia ref exp expediente asunto fecha firmado cliente proveedor empresa sl sa slu cif dni nie nif iban total importe base iva euros eur'.split(
      ' ',
    ),
);

const ADDRESS_WORD = String.raw`[\p{L}\p{N}º][\p{L}\p{N}º'’./\-]*`;

/** Separación entre palabras de una misma línea: nunca un salto de línea. */
const INLINE_SEP = String.raw`[ \t\u00a0]+`;

/** Piso, puerta, escalera… que pueden ir entre la vía y el código postal. */
const ADDRESS_UNIT = String.raw`\d{1,3}\s*[º°oª][ \t\u00a0]*[A-Za-z]?|bajo|baja|alto|entresuelo|principal|piso|puerta|escalera|bloque|portal|izq(?:uierda)?|der(?:echa)?|ático|atico|sotano|sótano|\d{1,4}|[A-Da-d]`;

/**
 * Una línea con «Calle …», «Avda. …», «C/ …», etc.
 * Se limita a una sola línea (sin `\s`, que cruzaría párrafos) y a pocas palabras
 * para no arrastrar el texto siguiente.
 */
const ADDRESS_LINE_RE = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:${ADDRESS_TYPE_ALT})\.?${INLINE_SEP}(?:[Dd]e(?:l)?${INLINE_SEP}|[Ll][Aa]s?${INLINE_SEP}|[Ll]os${INLINE_SEP}|[Ee][Ll]${INLINE_SEP}){0,2}(?:${ADDRESS_WORD}(?:${INLINE_SEP}${ADDRESS_WORD}){0,5})(?:[ \t\u00a0]*,?[ \t\u00a0]*(?:(?:${ADDRESS_UNIT})[ \t\u00a0]*[,./\-]?[ \t\u00a0]*){0,6}\b\d{5}\b(?:${INLINE_SEP}${ADDRESS_WORD})?)?`,
  'giu',
);

/**
 * Tipos de vía que, sin número ni código postal, son solo el nombre de un edificio
 * o una urbanización («Edificio Los Álamos», «Urbanización Las Palmeras»).
 */
const BUILDING_ONLY_TYPES = new Set([
  'edificio', 'portal', 'conjunto', 'residencial', 'grupo', 'apartado', 'apdo',
  'correos', 'parcela', 'poligono', 'pol', 'urbanizacion', 'urb', 'barrio', 'bo',
]);

/** Códigos postales españoles (5 dígitos, 01–52) precedidos de C.P., CP o «código postal». */
const POSTCODE_RE =
  /(?:\bC\.?[ \t]?P\.?|\bCP\b|c[oó]digo[ \t]+postal)[ \t]*[:.]?[ \t]*(\d{5})(?:[,\-][ \t]*|[ \t]+([A-ZÁÉÍÓÚÜÑ][\wáéíóúüñÁÉÍÓÚÜÑ'’.\-]*(?:[ \t]+[A-ZÁÉÍÓÚÜÑ][\wáéíóúüñÁÉÍÓÚÜÑ'’.\-]*){0,3}))?/g;

/** Bloques de firma y líneas «Lugar y fecha» típicos de documentos oficiales. */
const PLACE_DATE_RE =
  /\b(?:en|a)[ \t]+([A-ZÁÉÍÓÚÜÑ][\wáéíóúüñÁÉÍÓÚÜÑ'’.\-]*(?:[ \t]+(?:de|del|la|las|los)[ \t]+[A-ZÁÉÍÓÚÜÑ][\wáéíóúüñÁÉÍÓÚÜÑ'’.\-]*){0,3})[ \t]*,?[ \t]*a[ \t]+(\d{1,2})[ \t]+de[ \t]+([a-záéíóúüñ]+)[ \t]+de(?:l)?[ \t]+(\d{4})\b/gi;

/**
 * Carácter previo permitido antes de un nombre: inicio, salto de línea, espacio o
 * etiquetas de contexto (dos puntos y comas), pero nunca otra letra.
 */
function isNameBoundary(text: string, start: number): boolean {
  if (start <= 0) return true;
  const prev = text[start - 1];
  if (/\s/.test(prev)) return true;
  if (/[:.,;(\[«"“\-–—]/.test(prev)) return true;
  return false;
}

function isCapitalizedName(word: string): boolean {
  if (!word) return false;
  const first = word[0];
  if (!/[A-ZÁÉÍÓÚÜÑ]/.test(first)) return false;
  // Todo en mayúsculas (p. ej. «JUAN») cuenta solo si no es una sigla de 2–4 letras
  const letters = word.replace(/[^\p{L}]/gu, '');
  if (letters.length <= 1) return false;
  if (letters === letters.toUpperCase()) return letters.length > 2;
  return true;
}

/** Tratamientos que pueden preceder al nombre («Don», «Dra.», «Sr.»). */
const NAME_TITLES = new Set([
  'don', 'dona', 'doña', 'dña', 'dna', 'd', 'dr', 'dra', 'sr', 'sra', 'srta', 'prof', 'lic', 'ilmo', 'ilma',
]);

/** Quita los tratamientos iniciales de una secuencia de palabras. */
function dropLeadingTitles(words: string[]): string[] {
  let i = 0;
  while (i < words.length - 1 && NAME_TITLES.has(normalizeWord(words[i]))) i++;
  return words.slice(i);
}

/** Una sola palabra capitalizada del diccionario («Marta», «Álvarez») vale tras una etiqueta. */
function isValidSingleName(word: string): boolean {
  if (!isCapitalizedName(word)) return false;
  const n = normalizeWord(word);
  if (n.length < 3) return false;
  if (isNonPersonWord(word)) return false;
  if (NOT_PERSON_PLACES.has(n)) return false;
  if (!(GIVEN_NAMES.has(n) || SURNAMES.has(n))) return false;
  const letters = word.replace(/[^\p{L}]/gu, '');
  if (letters.length > 1 && letters === letters.toUpperCase() && letters.length < 3) return false;
  // Mejor exigir ≥ 4 letras en nombres sueltos: «Ana» o «Gómez» generan demasiados falsos positivos.
  return letters.length >= 4;
}

/** Palabra que nunca forma parte del nombre de una persona (encabezados, cargos, vías…). */
function isNonPersonWord(word: string): boolean {
  const n = normalizeWord(word);
  return (
    NAME_STOPWORDS.has(n) ||
    DOC_WORDS.has(n) ||
    ORG_HEADS.has(n) ||
    ADDRESS_TYPE_SET.has(n) ||
    ROMAN_NUMERALS.has(n)
  );
}

/**
 * Palabras de estructura (encabezados de sección, cargos y nombres de campos) que no
 * pueden formar parte de un nombre. Es una lista más estricta que `isNonPersonWord`:
 * no incluye palabras frecuentes que también son apellidos («Fuente», «Rosa»), porque
 * al final de la secuencia sí pueden ser un apellido real («Ana de la Fuente»).
 */
function isStructuralWord(word: string): boolean {
  const n = normalizeWord(word);
  return DOC_WORDS.has(n) || ORG_HEADS.has(n) || ROMAN_NUMERALS.has(n) || ADDRESS_TYPE_SET.has(n);
}

/**
 * Recorta los extremos de la secuencia que en realidad son encabezados o etiquetas
 * («Datos María Personales» → «María», «María García Datos» → «María García»).
 */
function trimToPersonWords(words: string[]): string[] {
  let start = 0;
  let end = words.length;
  while (start < end && isNonPersonWord(words[start])) start++;
  while (end > start && isStructuralWord(words[end - 1])) end--;
  return words.slice(start, end);
}

function stripParticles(words: string[]): string[] {
  return words.filter((w) => !NAME_PARTICLES.has(normalizeWord(w)));
}

function isDictName(words: string[]): boolean {
  const clean = stripParticles(words);
  if (clean.length === 0) return false;
  return clean.some((w) => {
    const n = normalizeWord(w);
    return n.length > 2 && (GIVEN_NAMES.has(n) || SURNAMES.has(n));
  });
}

/**
 * ¿La secuencia (ya recortada) tiene forma de nombre de persona? Comprueba la forma y
 * descarta encabezados, cargos, lugares y palabras con dígitos.
 */
function looksLikePersonName(words: string[]): boolean {
  const trimmed = trimToPersonWords(words);
  const contentWords = stripParticles(trimmed);
  if (contentWords.length < 2 || contentWords.length > 4) return false;
  // Las partículas («de», «del», «la») van en minúscula: solo se exige mayúscula inicial
  // en las palabras con contenido («Juan de Dios Molina», «María del Pino»).
  if (!contentWords.every(isCapitalizedName)) return false;

  for (const w of contentWords) {
    const n = normalizeWord(w);
    if (isStructuralWord(w)) return false;
    if (NOT_PERSON_PLACES.has(n)) return false;
    if (/\d/.test(w)) return false;
  }
  // Evitar «DNI 12345678Z» o siglas tipo «PDF» / «IVA», pero aceptar documentos en mayúsculas
  // cuando las palabras están en el diccionario («JOSÉ ÁLVAREZ») o son nombres largos.
  const allCaps = contentWords.every((w) => w === w.toUpperCase());
  if (allCaps && !isDictName(trimmed) && contentWords.some((w) => normalizeWord(w).length < 4)) {
    return false;
  }
  return true;
}

/**
 * ¿La secuencia viene precedida en la misma línea por una cabecera de organismo o empresa
 * («Centro de Salud …», «Instalaciones …»)? Entonces es una entidad, no una persona.
 */
function precededByOrgHead(text: string, start: number): boolean {
  const lineStart = text.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
  const before = text.slice(lineStart, start);
  const tokens = before
    .split(/[ \t\u00a0]+/)
    .map((t) => normalizeWord(t.replace(/[.,;:()«»"“”]/g, '')))
    .filter(Boolean);
  if (tokens.length === 0) return false;

  // Mira hasta tres palabras atrás: «Centro de Salud …», «Instituto de la Mujer …».
  // Solo se salta preposiciones y artículos; cualquier otra palabra corta la búsqueda.
  for (let i = tokens.length - 1, hops = 0; i >= 0 && hops < 3; i--, hops++) {
    if (ORG_HEADS.has(tokens[i])) return true;
    if (hops > 0 && !/^(?:de|del|la|las|los|el|y|e)$/.test(tokens[i])) break;
  }
  return false;
}

/** Nº de palabras con contenido que están en el diccionario de nombres o apellidos. */
function dictWordCount(words: string[]): number {
  return stripParticles(words).filter((w) => {
    const n = normalizeWord(w);
    return n.length > 2 && (GIVEN_NAMES.has(n) || SURNAMES.has(n));
  }).length;
}

/** Nº de veces que la secuencia aparece en la página (señal fuerte de nombre propio). */
function countNameOccurrences(text: string, words: string[]): number {
  if (words.length === 0) return 0;
  const pattern = words.map((w) => escapeRegExp(w)).join('[ \\t\\u00a0]{1,3}');
  const re = new RegExp(pattern, 'gi');
  return (text.match(re) ?? []).length;
}

/** Contadores de validación cruzada de una pasada de detección. */
export interface HeuristicStats {
  /** Nombres en el diccionario de nombres de pila o apellidos. */
  dictNameHits: number;
  /** Nombres que solo encajan por forma (mayúsculas iniciales). */
  shapeNameHits: number;
  /** Direcciones con tipo de vía reconocido. */
  addressHits: number;
  /** Veces que aparecieron secuencias de nombre solo por forma. */
  shapeSequences: number;
}

function pushNameMatch(
  matches: TextMatchSpan[],
  claimed: Array<[number, number]>,
  text: string,
  category: PiiCategory,
  start: number,
  end: number,
  stats: HeuristicStats,
  dict: boolean,
) {
  let s = start;
  let e = end;
  while (s < e && /\s/.test(text[s])) s++;
  while (e > s && /\s/.test(text[e - 1])) e--;
  if (e - s < 3) return;
  if (matches.some((m) => s < m.end && e > m.start)) return;
  matches.push({ category, text: text.slice(s, e), start: s, end: e });
  claimed.push([s, e]);
  if (category === 'name') {
    if (dict) stats.dictNameHits++;
    else stats.shapeNameHits++;
  }
}

/**
 * Detecta nombres de personas con diccionario + forma + contexto.
 * `contextual` activa las reglas que dependen de etiquetas («Titular:», «Firmado por»,
 * bloques de firma), pensadas para el escaneo por lotes del botón «Detectar nombres».
 */
export function detectPersonNamesInText(
  text: string,
  options: { contextual?: boolean; stats?: HeuristicStats } = {},
): Array<{ start: number; end: number; dict: boolean }> {
  const stats = options.stats;
  const results: Array<{ start: number; end: number; dict: boolean }> = [];
  const claimed: Array<[number, number]> = [];
  const push = (start: number, end: number) => {
    let s = start;
    let e = end;
    while (s < e && /\s/.test(text[s])) s++;
    while (e > s && /\s/.test(text[e - 1])) e--;
    if (e - s < 3) return;
    if (claimed.some(([cs, ce]) => s < ce && e > cs)) return;
    if (results.some((r) => s < r.end && e > r.start)) return;
    const words = text
      .slice(s, e)
      .split(/\s+/)
      .filter((w) => w && !NAME_PARTICLES.has(normalizeWord(w)));
    const dict = isDictName(words);
    if (!dict && stats) stats.shapeNameHits++;
    if (dict && stats) stats.dictNameHits++;
    results.push({ start: s, end: e, dict });
  };

  // 1) Etiquetas de contexto: «Titular:», «Firmado por», «Nombre y apellidos»…
  //    La etiqueta y el nombre deben estar en la misma línea: antes se colaba el primer
  //    encabezado del párrafo siguiente («… del arrendatario.\n\nQUINTA…»).
  const labelRe = new RegExp(
    String.raw`(?:\b(?:nombre(?:[ \t]+y[ \t]+apellidos)?|\bfirmad[oa][ \t]+por|\ba[ \t]+favor[ \t]+de|\btitular(?:es)?|\binteresad[oa]|\bsolicitante|\bbeneficiari[oa]|\barrendatari[oa]|\bpropietari[oa]|\bemplead[oa]|\btrabajador(?:a)?|\bautor(?:a)?|\brepresentante(?:[ \t]+legal)?|\bapoderad[oa]|\bresponsable|\bcontacto|\bnotificaciones[ \t]+a|\bdestinatari[oa]|\bremitente|\bdeudor(?:a)?|\bavalista|\btestigo|\btutor(?:a)?|\bcónyuge|\bconyuge|\bpadre|\bmadre|\bsr\.?|\bsra\.?|\bsrta\.?|\bd\.|\bdña\.?|\bdon|\bdoña|\bdr\.?|\bdra\.?)[ \t]*[:.\-]?[ \t]*)`,
    'gi',
  );
  let m: RegExpExecArray | null;
  labelRe.lastIndex = 0;
  while ((m = labelRe.exec(text)) !== null) {
    const labelEnd = m.index + m[0].length;
    const lineEnd = text.indexOf('\n', labelEnd);
    const limit = Math.min(lineEnd === -1 ? text.length : lineEnd, labelEnd + 80);
    const snippet = text.slice(labelEnd, limit);
    const nameMatch = snippet.match(
      new RegExp(
        String.raw`^(${NAME_WORD}(?:${NAME_SEP}(?:${NAME_JOINER}${NAME_SEP}){0,2}${NAME_WORD}){0,4})`,
      ),
    );
    if (!nameMatch) continue;
    const rawWords = nameMatch[1].split(/[ \t\u00a0]+/).filter(Boolean);
    const words = trimToPersonWords(dropLeadingTitles(rawWords));
    if (words.length === 0) continue;
    const contentWords = stripParticles(words);
    if (contentWords.length < 1) continue;
    // Tras una etiqueta explícita basta con una palabra del diccionario («Titular: Marta»).
    const valid =
      contentWords.length >= 2
        ? looksLikePersonName(words)
        : isValidSingleName(contentWords[0]);
    if (!valid) continue;
    const from = nameMatch[1].indexOf(words[0]);
    const lastWord = words[words.length - 1];
    const to = nameMatch[1].lastIndexOf(lastWord) + lastWord.length;
    push(labelEnd + Math.max(0, from), labelEnd + to);
  }

  // 2) Secuencias capitalizadas con diccionario (o repetidas en la página) y forma de nombre
  const seqRe = new RegExp(
    String.raw`${NAME_WORD}(?:${NAME_SEP}(?:${NAME_JOINER}${NAME_SEP}){0,2}${NAME_WORD}){1,3}`,
    'g',
  );
  seqRe.lastIndex = 0;
  while ((m = seqRe.exec(text)) !== null) {
    const raw = m[0];
    const start = m.index;
    const end = start + raw.length;
    if (!isNameBoundary(text, start)) {
      seqRe.lastIndex = start + 1;
      continue;
    }
    const allWords = raw.split(/[ \t\u00a0]+/).filter(Boolean);
    const words = trimToPersonWords(dropLeadingTitles(allWords));
    if (words.length === 0) {
      seqRe.lastIndex = start + 1;
      continue;
    }
    // Desplazar el inicio para no incluir el tratamiento ni las etiquetas recortadas
    const skipped = raw.indexOf(words[0]);
    const nameStart = start + (skipped >= 0 ? skipped : 0);
    const lastWord = words[words.length - 1];
    const lastIdx = raw.lastIndexOf(lastWord);
    const nameEnd = start + lastIdx + lastWord.length;

    if (!looksLikePersonName(words)) {
      if (stats && words.length === 2 && words.every(isCapitalizedName)) stats.shapeSequences++;
      // Reintentar desde la siguiente palabra para no perder nombres tras un título o conector
      seqRe.lastIndex = start + 1;
      continue;
    }

    // «San Sebastián», «Puerto de Santa María»: nombres de santos y lugares, no de personas.
    if (words.some((w) => /^(?:san|santa|santo|sant)$/.test(normalizeWord(w)))) {
      seqRe.lastIndex = start + 1;
      continue;
    }

    // «Santiago de Compostela», «Cruz de Tenerife»: con partículas («de», «del») hace falta
    // más de un apellido/nombre conocido; si no, casi siempre es un topónimo.
    if (
      words.some((w) => /^(?:de|del)$/.test(normalizeWord(w))) &&
      dictWordCount(words) < 2
    ) {
      seqRe.lastIndex = start + 1;
      continue;
    }

    // Señales negativas: entidad con sufijo societario o cabecera de organismo/empresa.
    if (ORG_TAIL_RE.test(text.slice(nameEnd, nameEnd + 8)) || precededByOrgHead(text, nameStart)) {
      seqRe.lastIndex = start + 1;
      continue;
    }

    // Sin respaldo del diccionario solo aceptamos el nombre si se repite en la página
    // (los documentos repiten el nombre del titular, del firmante, etc.).
    if (!isDictName(words) && countNameOccurrences(text, words) < 2) {
      if (stats) stats.shapeSequences++;
      seqRe.lastIndex = start + 1;
      continue;
    }

    push(nameStart, nameEnd);
  }

  return results;
}

/** Detecta direcciones postales españolas (tipo de vía + nombre, C.P., «lugar y fecha»). */
export function detectPostalAddressesInText(
  text: string,
  options: { contextual?: boolean; stats?: HeuristicStats } = {},
): Array<{ start: number; end: number }> {
  const results: Array<{ start: number; end: number }> = [];
  const push = (start: number, end: number) => {
    let s = start;
    let e = end;
    while (s < e && /\s/.test(text[s])) s++;
    while (e > s && /[\s,;:.\-]$/.test(text[e - 1])) e--;
    if (e - s < 4) return;
    if (results.some((r) => s < r.end && e > r.start)) return;
    results.push({ start: s, end: e });
    if (options.stats) options.stats.addressHits++;
  };

  // 1) Vía con tipo reconocido
  ADDRESS_LINE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ADDRESS_LINE_RE.exec(text)) !== null) {
    const raw = m[0];
    // Recortar palabras de cierre que en realidad son etiquetas
    const words = raw.split(/[ \t\u00a0]+/).filter(Boolean);
    const kept: string[] = [];
    for (const w of words) {
      if (kept.length >= 1 && ADDRESS_NAME_STOP.has(normalizeWord(w))) break;
      if (kept.length >= 1 && /^(?:n|nº|n\.|num\.?)$/i.test(w)) break;
      kept.push(w);
    }
    while (kept.length > 1 && /[,;:]$/.test(kept[kept.length - 1])) kept.pop();
    if (kept.length < 2) continue;
    // Debe haber al menos una palabra con letras tras el tipo de vía
    const nameWords = kept
      .slice(1)
      .filter((w) => !/^(?:de|del|la|las|los|el)$/i.test(w));
    const content = nameWords.join(' ');
    if (!/[a-záéíóúüñ]/i.test(content)) continue;
    // En texto en minúsculas exigimos que el nombre de la vía empiece en mayúscula
    // (evita «la calle está sucia» sin descartar documentos escritos en mayúsculas).
    if (!/[A-ZÁÉÍÓÚÜÑ]/.test(content)) continue;

    const firstWord = normalizeWord(kept[0].replace(/[.:]/g, ''));
    const hasNumber = /\d/.test(raw);
    // «Edificio Los Álamos» o «Urbanización Las Palmeras» no son una dirección postal
    // completa: exigen número, piso o código postal para considerarse datos personales.
    if (!hasNumber && BUILDING_ONLY_TYPES.has(firstWord)) continue;

    const lastKept = kept[kept.length - 1];
    const lastIdx = raw.lastIndexOf(lastKept);
    push(m.index, m.index + lastIdx + lastKept.length);
  }

  // 2) Códigos postales con localidad
  POSTCODE_RE.lastIndex = 0;
  while ((m = POSTCODE_RE.exec(text)) !== null) {
    const cp = m[1];
    const num = parseInt(cp.slice(0, 2), 10);
    if (!(num >= 1 && num <= 52)) continue;
    push(m.index, m.index + m[0].length);
  }

  // 3) «Lugar y fecha»: «En Sevilla, a 5 de mayo de 2026»
  PLACE_DATE_RE.lastIndex = 0;
  while ((m = PLACE_DATE_RE.exec(text)) !== null) {
    if (!options.contextual) continue;
    push(m.index, m.index + m[0].length);
  }

  return results;
}

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?)*\.[a-zA-Z]{2,}/g;
const IBAN_RE = /\b[A-Za-z]{2}\d{2}(?:[ \-]?[A-Za-z0-9]{2,4}){3,8}\b/g;
const CARD_RE = /\b(?:\d[ \.\-]?){12,18}\d\b/g;
const DNI_RE = /\b(?:[XYZxyz][\s.\-]?\d{7}|\d{1,2}(?:\.\d{3}){2}|\d{8})[\s.\-]?[A-Za-z]\b/g;
// Teléfonos con prefijo internacional (+...) o españoles de 9 dígitos empezando por 6, 7, 8 o 9.
const INTL_PHONE_RE = /\+\d{1,3}[ .\-]?\(?\d{1,4}\)?(?:[ .\-]?\d{2,4}){2,4}\b/g;
const ES_PHONE_RE = /(?<![\d.,])(?:[6789]\d{2}[ .\-]?\d{2}[ .\-]?\d{2}[ .\-]?\d{2}|[6789]\d{2}[ .\-]\d{3}[ .\-]\d{3}|\([6789]\d{1,2}\)[ .\-]?\d{3}[ .\-]?\d{2}[ .\-]?\d{2}|[6789]\d{8})(?![\d.,])/g;

/** Detecta datos personales en texto plano devolviendo sus posiciones exactas (sin solapamientos entre tipos automáticos). */
export function detectPiiInText(text: string, options: DetectOptions = {}): TextMatchSpan[] {
  const enabled = new Set<PiiCategory>(
    options.categories ?? ['dni', 'email', 'phone', 'iban', 'card', 'name', 'address', 'custom'],
  );
  const matches: TextMatchSpan[] = [];
  const claimed: Array<[number, number]> = [];

  const addMatch = (category: PiiCategory, start: number, end: number, claim = true) => {
    const value = text.slice(start, end).trim();
    if (!value) return;
    // Ajustar espacios en los extremos
    let s = start;
    let e = end;
    while (s < e && /\s/.test(text[s])) s++;
    while (e > s && /\s/.test(text[e - 1])) e--;
    matches.push({ category, text: text.slice(s, e), start: s, end: e });
    if (claim) claimed.push([s, e]);
  };

  const scan = (re: RegExp, category: PiiCategory, validate?: (m: string) => boolean) => {
    if (!enabled.has(category)) return;
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const raw = m[0];
      if (!raw || m.index === undefined) {
        if (re.lastIndex === m?.index) re.lastIndex++;
        continue;
      }
      const start = m.index;
      const end = start + raw.length;
      if (overlaps(start, end, claimed)) continue;
      if (validate && !validate(raw)) continue;
      addMatch(category, start, end, true);
    }
  };

  const ibanValidator = options.relaxedValidation
    ? (raw: string) => {
        const c = raw.replace(/[\s\-]/g, '').toUpperCase();
        if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(c)) return false;
        return c.startsWith('ES') ? c.length === 24 : c.length >= 15 && c.length <= 34;
      }
    : isValidIban;

  const dniValidator = options.relaxedValidation
    ? (raw: string) =>
        /^(?:[XYZ]\d{7}|\d{8})[A-Z]$/.test(raw.replace(/[\s.\-]/g, '').toUpperCase())
    : isValidDniOrNie;

  // Orden de prioridad: lo más específico reclama primero su tramo de texto.
  scan(EMAIL_RE, 'email');
  scan(IBAN_RE, 'iban', ibanValidator);
  scan(CARD_RE, 'card', isValidCard);
  scan(DNI_RE, 'dni', dniValidator);

  scan(INTL_PHONE_RE, 'phone', (raw) => {
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 9 || digits.length > 15) return false;
    // Evitar falsos positivos de Luhn/IBAN ya descartados si parece fecha
    return !/\d{4}[ .\-]\d{1,2}[ .\-]\d{1,2}$/.test(raw);
  });

  scan(ES_PHONE_RE, 'phone', (raw) => {
    const digits = raw.replace(/\D/g, '');
    if (digits.length !== 9) return false;
    // Descartar secuencias tipo 123456789 o fechas compactas
    if (/^(\d)\1+$/.test(digits)) return false;
    return true;
  });

  // Nombres de persona y direcciones postales: heurísticas locales (diccionario + forma + contexto).
  // Se ejecutan después de DNI/IBAN/teléfono para no reclamar tramos que no les corresponden.
  if (enabled.has('name')) {
    for (const n of detectPersonNamesInText(text, { contextual: true, stats: options.stats })) {
      if (!overlaps(n.start, n.end, claimed)) addMatch('name', n.start, n.end, true);
    }
  }

  if (enabled.has('address')) {
    for (const a of detectPostalAddressesInText(text, { contextual: true, stats: options.stats })) {
      if (!overlaps(a.start, a.end, claimed)) addMatch('address', a.start, a.end, true);
    }
  }

  // Reglas tolerantes específicas de OCR: errores habituales de reconocimiento (Z->7/2, @->O/0/Q/&)
  if (options.relaxedValidation) {
    if (enabled.has('dni')) {
      const labelDni =
        /\b(?:DNI|NIE|NIF)\b[ \t]*[:.]?[ \t]*([XYZxyz]?\d(?:[. \t]?\d){6,7}(?:[ \t.-]?[A-Za-z0-9])?)(?![\dA-Za-z])/g;
      let m: RegExpExecArray | null;
      while ((m = labelDni.exec(text)) !== null) {
        const value = m[1];
        const clean = value.replace(/[\s.\-]/g, '');
        if (!/^(?:[XYZxyz]\d{7}[A-Za-z0-9]?|\d{8}[A-Za-z0-9]?|\d{9})$/.test(clean)) continue;
        const start = m.index + m[0].indexOf(value);
        const end = start + value.length;
        if (!overlaps(start, end, claimed)) addMatch('dni', start, end, true);
      }
    }

    if (enabled.has('email')) {
      const ocrEmail =
        /[a-zA-Z0-9%+-]*[._-][a-zA-Z0-9._%+-]*[oO0@Q&©][a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,}\b|[a-zA-Z0-9._%+-]+[@Q&©][a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,}\b/g;
      scan(ocrEmail, 'email');

      const labelEmail = /\b(?:Correo|E-?mail|Mail)\b\s*[:.]?\s*([a-zA-Z0-9._%+-]+[oO0@Q&©][a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g;
      let m: RegExpExecArray | null;
      while ((m = labelEmail.exec(text)) !== null) {
        const value = m[1];
        const start = m.index + m[0].indexOf(value);
        const end = start + value.length;
        if (!overlaps(start, end, claimed)) addMatch('email', start, end, true);
      }
    }

    // Reordenar tras añadir coincidencias OCR
    matches.sort((a, b) => a.start - b.start || a.end - b.end);
  }

  const terms = (options.customTerms ?? [])
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  if (enabled.has('custom') && terms.length > 0) {
    const { normalized, startMap, endMap } = buildNormalizedIndex(text);
    const wholeWord = options.wholeWordCustom ?? true;

    for (const term of terms) {
      const normTerm = buildNormalizedIndex(term).normalized.trim();
      if (normTerm.length < 2) continue;
      const escapedParts = normTerm
        .split(/\s+/)
        .filter(Boolean)
        .map((p) => escapeRegExp(p));
      if (escapedParts.length === 0) continue;

      let pattern = escapedParts.join('[\\s\\u00a0\\-]+');
      if (wholeWord) {
        if (/^[a-z0-9]/.test(normTerm)) pattern = `(?<![a-z0-9])${pattern}`;
        if (/[a-z0-9]$/.test(normTerm)) pattern = `${pattern}(?![a-z0-9])`;
      }

      const re = new RegExp(pattern, 'g');
      let m: RegExpExecArray | null;
      while ((m = re.exec(normalized)) !== null) {
        if (!m[0]) {
          re.lastIndex++;
          continue;
        }
        const ns = m.index;
        const ne = ns + m[0].length;
        const os = startMap[ns];
        const oe = endMap[ne - 1];
        // Evitar duplicar exactamente el mismo tramo si dos términos coinciden igual
        if (!matches.some((x) => x.start === os && x.end === oe && x.category === 'custom')) {
          addMatch('custom', os, oe, false);
        }
      }
    }
  }

  return matches.sort((a, b) => a.start - b.start || a.end - b.end);
}
