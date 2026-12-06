# Beat Architekt (Phase 43): Beispielnetz fuer TouchDesigner, das auf die OSC-Daten der Visuals-Bridge reagiert.
#
# Anwendung: In TouchDesigner den Textport oeffnen (Alt+T), diesen Text einfuegen oder per
#   exec(open(r'<Pfad>/build_beat_architekt_osc.py').read())
# ausfuehren. Es entsteht /project1/beat_architekt_osc. Diesen Base COMP mit Rechtsklick > "Save Component .tox"
# als beat_architekt_osc.tox speichern. Die Bridge sendet standardmaessig an 127.0.0.1:7000.
#
# Aufbau:
#   osc_in (OSC In DAT, Port 7000) -> osc_callbacks (onReceiveOSC) -> ba_values (Constant CHOP)
#   ba_values -> ba_lag (Lag CHOP, Kick klingt in ca. 0,2 s ab)
#   kick_circle (Circle TOP): Radius folgt dem Kick, Farbe folgt den Baendern
#
# Kanaele in ba_values: kick, snare, hat (1 beim Onset, danach 0), band0..band3 (0..1), phase (0..1), lufs, bpm,
# audiolatency (ms). Die Ereignisse kommen um "audiolatency" vor dem hoerbaren Ton an; zum Angleichen den Lag- oder
# einen Delay-CHOP auf diese Zeit stellen.

PORT = 7000
CHANNELS = ['kick', 'snare', 'hat', 'band0', 'band1', 'band2', 'band3', 'phase', 'lufs', 'bpm', 'audiolatency']

parent_comp = op('/project1')
base = parent_comp.op('beat_architekt_osc') or parent_comp.create(baseCOMP, 'beat_architekt_osc')
failed = []


def setpar(o, name, value=None, expr=None):
    """Parameter setzen; bei abweichendem Namen in dieser TouchDesigner-Version nur melden statt abbrechen."""
    try:
        p = getattr(o.par, name)
        if expr is not None:
            p.expr = expr
            p.mode = ParMode.EXPRESSION
        else:
            p.val = value
    except Exception as e:
        failed.append('%s.%s (%s)' % (o.name, name, e))


def get(kind, name):
    return base.op(name) or base.create(kind, name)


values = get(constantCHOP, 'ba_values')
for i, ch in enumerate(CHANNELS):
    setpar(values, 'const%dname' % i, ch)
    setpar(values, 'const%dvalue' % i, -60.0 if ch == 'lufs' else 0.0)

lag = get(lagCHOP, 'ba_lag')
lag.inputConnectors[0].connect(values)
setpar(lag, 'lag1', 0.0)
setpar(lag, 'lag2', 0.2)
setpar(lag, 'lagunit', 'seconds')

callbacks = get(textDAT, 'osc_callbacks')
callbacks.text = '''# Beat Architekt OSC: Werte in ba_values schreiben
CHANNELS = %r
IDX = {name: i for i, name in enumerate(CHANNELS)}

def _set(name, value):
    op('ba_values').par['const%%dvalue' %% IDX[name]] = value

def _pulse(name):
    _set(name, 1.0)
    run("op('ba_values').par['const%%dvalue' %% args[0]] = 0.0", IDX[name], delayFrames=1, fromOP=me)

def onReceiveOSC(dat, rowIndex, message, bytes, timeStamp, address, args, peer):
    if address == '/ba/onset/kick':
        _pulse('kick')
    elif address == '/ba/onset/snare':
        _pulse('snare')
    elif address == '/ba/onset/hat':
        _pulse('hat')
    elif address == '/ba/bands' and len(args) == 4:
        for i in range(4):
            _set('band%%d' %% i, float(args[i]))
    elif address == '/ba/beat' and len(args) == 3:
        _set('phase', float(args[2]))
    elif address == '/ba/loudness' and args:
        _set('lufs', float(args[0]))
    elif address == '/ba/bpm' and args:
        _set('bpm', float(args[0]))
    elif address == '/ba/audio-latency' and args:
        _set('audiolatency', float(args[0]))
    return
''' % (CHANNELS,)

osc = get(oscinDAT, 'osc_in')
setpar(osc, 'port', PORT)
setpar(osc, 'callbacks', 'osc_callbacks')

circle = get(circleTOP, 'kick_circle')
# Radius: Grundgroesse plus Kick-Impuls (Lag laesst ihn abklingen); Farbe: tiefe Baender magenta, Hoehen cyan
setpar(circle, 'radiusx', expr="0.12 + 0.3 * op('ba_lag')['kick']")
setpar(circle, 'radiusy', expr="0.12 + 0.3 * op('ba_lag')['kick']")
setpar(circle, 'fillcolorr', expr="0.2 + 0.8 * op('ba_lag')['band0']")
setpar(circle, 'fillcolorg', expr="0.2 * op('ba_lag')['band2']")
setpar(circle, 'fillcolorb', expr="0.4 + 0.6 * op('ba_lag')['band3']")

for i, o in enumerate([osc, callbacks, values, lag, circle]):
    o.nodeX, o.nodeY = i * 200, 0

print('Beat Architekt OSC-Netz in %s angelegt (Port %d).' % (base.path, PORT))
if failed:
    print('Nicht gesetzt (Parametername in dieser TouchDesigner-Version anders, bitte von Hand setzen):')
    for f in failed:
        print('  ' + f)
