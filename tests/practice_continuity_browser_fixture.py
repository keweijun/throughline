"""Four exercises in the original section, including successful and incomplete attempts."""
import json,tempfile
from pathlib import Path
from throughline.api import execute
from throughline.server.settings import TeacherSettings
from throughline.server import serve
scratch=tempfile.TemporaryDirectory();root=Path(scratch.name)
execute(root,{'op':'course.init','title':'Practice continuity'})
execute(root,{'op':'curriculum.save','concepts':[{'id':'a','title':'Original section'},{'id':'b','title':'Next section'}],'route':['a','b'],'coverage':[]})
execute(root,{'op':'mainline.enter','concept_id':'a','goal':'Original goal','next_step':'practice','request_id':'a'})
def complete(job,result):
 execute(root,{'op':'practice.job','job':job})
 execute(root,{'op':'stream.start','id':job['id'],'concept_id':'a','prompt':'Exercise service','channel':'practice','record_user':False})
 execute(root,{'op':'stream.event','id':job['id'],'attempt':1,'sequence':1,'kind':'final','text':json.dumps(result)})
 execute(root,{'op':'stream.event','id':job['id'],'attempt':1,'sequence':2,'kind':'complete'})
 execute(root,{'op':'practice.complete','id':job['id']})
complete({'id':'questions','concept_id':'a','action':'generate'},{'questions':[{'question':q,'origin':'self_created','source_refs':[]} for q in ('First exercise','Second exercise, in two parts:\nUse the rule from the lesson.\n1. State the rule.\n2. Apply it to $x=2$.','Needs work exercise','Passed exercise')]})
for index,outcome in ((2,'needs_work'),(3,'passed')):
 complete({'id':'assess'+str(index),'concept_id':'a','action':'assess','task_id':'questions:'+str(index),'answer':r'An attempt: \(E=mc^2\)'},{'feedback':r'Teacher feedback: \[E=mc^2\]','outcome':outcome})
class Runner:
 def run(self,prompt,cwd,emit,cancel):
  # A request saying "wait for Stop" waits until the learner stops it; an ask gets a valid answer; any other practice
  # request gets prose, which fails format validation.
  if 'wait for Stop' in prompt:
   cancel.wait(20);return
  emit({'kind':'final','text':'{"feedback":"It means: apply the rule to a new case."}' if 'Learner question:' in prompt else 'New section explanation'});emit({'kind':'complete'})
try:serve(root,port=0,runner=Runner(),settings=TeacherSettings(Path(root)/'settings.json'),on_ready=lambda port:print(port,flush=True))
finally:scratch.cleanup()
