import uuid,re,json,os,sqlite3,datetime,contextlib,sys
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path

os.umask(0o077)
root=Path(__file__).resolve().parent
data=root/'data'
data.mkdir(exist_ok=True)
db=data/'需求.sqlite3'
host='127.0.0.1'
port=int(os.environ.get('BOARD_PORT','18743'))
origin=f'http://{host}:{port}'
def encode(x):return json.dumps(x,ensure_ascii=False).encode()
@contextlib.contextmanager
def connect():
    with contextlib.closing(sqlite3.connect(db)) as c, c:
        yield c
def write(c,s,version):
    if 'lineSpacing' in s:
        spacing=s['lineSpacing']
        if spacing not in (1,1.25,1.5,1.75,2,2.5,3):spacing=2
        c.execute('REPLACE INTO board_layout VALUES(1,?)',(spacing,))
    columns=s.get('columns',[])
    c.execute('REPLACE INTO fields VALUES(1,?)',(encode(columns).decode(),))
    c.execute('DELETE FROM cell_data')
    c.executemany('INSERT INTO cell_data VALUES(?,?)',[
        (i,encode({k:v for k,v in r.items() if k.startswith('c_')}).decode()) for i,r in enumerate(s['rows'])])
    c.execute('DELETE FROM requirements')
    c.executemany('INSERT INTO requirements VALUES(?,?,?,?,?,?,?,?)',
        [(i,r['name'],r['p'],r['s'],r['note'],json.dumps(r.get('rich'),ensure_ascii=False),r['created'],r['updated']) for i,r in enumerate(s['rows'])])
    c.execute('REPLACE INTO settings VALUES(1,?,?,?)',(version,s['group'],s['reverse']))
def read(c):
    v,g,r=c.execute('SELECT version,grouping,reverse FROM settings').fetchone()
    rows=[dict(name=n,p=p,s=s,note=t,rich=json.loads(j),created=a,updated=b) for _,n,p,s,t,j,a,b in c.execute('SELECT * FROM requirements ORDER BY pos')]
    for pos,values in c.execute('SELECT * FROM cell_data'):
        rows[pos].update(json.loads(values))
    cols=c.execute('SELECT definitions FROM fields').fetchone()
    layout=c.execute('SELECT line_spacing FROM board_layout WHERE id=1').fetchone()
    return dict(version=v,state=dict(lineSpacing=layout[0] if layout else 2,rows=rows,group=g,reverse=bool(r),columns=json.loads(cols[0]) if cols else []))
with connect() as c:
    c.execute('CREATE TABLE IF NOT EXISTS requirements(pos INTEGER PRIMARY KEY,name TEXT,priority TEXT,progress TEXT,note TEXT,rich TEXT,created TEXT,updated TEXT)')
    c.execute('CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY,version INTEGER,grouping TEXT,reverse INTEGER)')
    c.execute('CREATE TABLE IF NOT EXISTS fields(id INTEGER PRIMARY KEY,definitions TEXT)')
    c.execute('CREATE TABLE IF NOT EXISTS cell_data(pos INTEGER PRIMARY KEY,content TEXT)')
    c.execute('CREATE TABLE IF NOT EXISTS board_layout(id INTEGER PRIMARY KEY,line_spacing REAL)')
    c.execute('CREATE TABLE IF NOT EXISTS appearance(id INTEGER PRIMARY KEY,theme TEXT)')
    # Board 1 continues to use the original tables, including for older clients.
    c.execute('CREATE TABLE IF NOT EXISTS boards(id INTEGER PRIMARY KEY,name TEXT UNIQUE COLLATE NOCASE,version INTEGER,content TEXT)')
    c.execute("INSERT INTO boards SELECT 1,'默认表格',0,NULL WHERE NOT EXISTS(SELECT 1 FROM boards WHERE id=1)")
    if not c.execute('SELECT * FROM settings').fetchone():
        write(c,json.loads((root/'seed.json').read_text()),0)
def board_id(path):
    if path=='/state':return 1
    match=re.fullmatch(r'/state/([1-9][0-9]{0,14})',path)
    return int(match[1]) if match else None

def board_state(c,bid):
    c.execute('BEGIN')
    row=c.execute('SELECT version,content FROM boards WHERE id=? AND name IS NOT NULL',(bid,)).fetchone()
    if not row:return None
    if bid==1:
        result=read(c)
    else:
        result=dict(version=row[0],state=json.loads(row[1]))
    result['boards']=[dict(id=i,name=n) for i,n in c.execute('SELECT id,name FROM boards WHERE name IS NOT NULL ORDER BY id')]
    return result

def create_board(c,name):
    first=dict(id='c_'+str(uuid.uuid4()),title='名称',type='text')
    empty=dict(group='',reverse=False,lineSpacing=2,rows=[],columns=[first])
    return c.execute('INSERT INTO boards(name,version,content) VALUES(?,0,?)',(name,encode(empty).decode())).lastrowid

def delete_board(c,body):
    target=body['id']
    if type(target)!=int or not 0<target<10**15 or type(body['version'])!=int:return 400,{}
    c.execute('BEGIN IMMEDIATE')
    row=c.execute('SELECT name,version FROM boards WHERE id=? AND name IS NOT NULL',(target,)).fetchone()
    if not row:return 404,{}
    version=c.execute('SELECT version FROM settings').fetchone()[0] if target==1 else row[1]
    if row[0]!=body['name'] or version!=body['version']:return 409,{}
    # Reserve the id so stale tabs and bookmarks cannot modify a future board.
    c.execute('UPDATE boards SET name=NULL,content=NULL WHERE id=?',(target,))
    if target==1:
        write(c,dict(rows=[],columns=[],group='',reverse=False,lineSpacing=2),version+1)
    next_id=c.execute('SELECT min(id) FROM boards WHERE name IS NOT NULL').fetchone()[0]
    return 200,dict(id=next_id or create_board(c,'空白表格'))

def backup(c):
    dest=data/(str(datetime.date.today())+'.sqlite3')
    if not dest.exists():
        tmp=dest.with_suffix('.tmp')
        with contextlib.closing(sqlite3.connect(tmp)) as out:c.backup(out)
        tmp.replace(dest)
class Handler(BaseHTTPRequestHandler):
    def reply(self,status,x,html=False):
        body=x if html else encode(x)
        self.send_response(status)
        self.send_header('Cache-Control','no-store')
        self.send_header('Content-Type',('text/html' if html else 'application/json')+'; charset=utf-8')
        self.send_header('Content-Length',str(len(body)))
        self.send_header('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; frame-ancestors 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(body)
    def do_GET(self):
        if self.headers.get('Host')!=origin[7:]:return self.reply(403,{})
        if self.path=='/' or re.fullmatch(r'/board/[1-9][0-9]{0,14}',self.path):
            with connect() as c:
                pref=c.execute('SELECT theme FROM appearance WHERE id=1').fetchone()
            theme=pref[0] if pref and pref[0] in ('light','dark') else 'system'
            page=(root/'board.html').read_bytes().replace(b'data-theme="system"',b'data-theme="'+theme.encode()+b'"',1)
            return self.reply(200,page,True)
        bid=board_id(self.path)
        if bid:
            with connect() as c:result=board_state(c,bid)
            if result:return self.reply(200,result)
            with connect() as c:first=c.execute('SELECT min(id) FROM boards WHERE name IS NOT NULL').fetchone()[0]
            return self.reply(404,dict(first=first))
        self.reply(404,{})
    def do_POST(self):
        bid=board_id(self.path)
        if not bid and self.path not in ('/boards','/theme','/boards/delete'):return self.reply(404,{})
        if self.headers.get('Host')!=origin[7:] or self.headers.get('Origin')!=origin or self.headers.get_content_type()!='application/json':return self.reply(403,{})
        try:
            size=int(self.headers['Content-Length'])
            if not 0<size<=16000000:return self.reply(413,{})
            body=json.loads(self.rfile.read(size))
            if self.path=='/theme':
                theme=body['theme']
                if theme not in ('system','light','dark'):return self.reply(400,{})
                with connect() as c:c.execute('REPLACE INTO appearance VALUES(1,?)',(theme,))
                return self.reply(200,dict(theme=theme))
            if self.path=='/boards/delete':
                with connect() as c:status,result=delete_board(c,body)
                return self.reply(status,result)
            if self.path=='/boards':
                name=body.get('name')
                if not isinstance(name,str) or not 1<=len(name.strip())<=40:return self.reply(400,{})
                name=name.strip()
                try:
                    with connect() as c:
                        if 'id' in body:
                            target=body['id']
                            if type(target)!=int or not 0<target<10**15:return self.reply(400,{})
                            if not c.execute('UPDATE boards SET name=? WHERE id=? AND name IS NOT NULL',(name,target)).rowcount:return self.reply(404,{})
                        else:
                            target=create_board(c,name)
                except sqlite3.IntegrityError:return self.reply(409,{})
                return self.reply(200,dict(id=target,name=name))
            s=body['state']
            if not s.get('columns'):return self.reply(409,{})
            groups={f['id'] for f in s['columns'] if f['type']=='select'}
            if s['group'] not in groups|{''} or not isinstance(s['rows'],list):raise ValueError()
            with connect() as c:
                c.execute('BEGIN IMMEDIATE')
                if bid==1:
                    if not c.execute('SELECT 1 FROM boards WHERE id=1 AND name IS NOT NULL').fetchone():return self.reply(409,{})
                    v=c.execute('SELECT version FROM settings').fetchone()[0]
                    if v!=body['version']:return self.reply(409,{})
                    write(c,s,v+1)
                else:
                    v=body['version']
                    if type(v)!=int or not 0<=v<10**15:return self.reply(400,{})
                    if not c.execute('UPDATE boards SET version=version+1,content=? WHERE id=? AND name IS NOT NULL AND version=?',
                                     (encode(s).decode(),bid,v)).rowcount:return self.reply(409,{})
            try:
                with connect() as c:backup(c)
            except (OSError,sqlite3.Error) as e:
                print(e,file=sys.stderr)
            self.reply(200,dict(version=v+1))
        except (KeyError,ValueError,TypeError):self.reply(400,{})
        except (sqlite3.Error,OSError) as e:
            print(e,file=sys.stderr)
            self.reply(500,{})
    def log_message(self,*args):pass
ThreadingHTTPServer((host,port),Handler).serve_forever()
