import tempfile
import unittest
from throughline.api import execute
from support import taught

class PreparationState(unittest.TestCase):
    def test_the_next_section_is_prepared_once_a_lesson_starts_and_its_use_is_recorded(self):
        from throughline.store import OperationError
        with tempfile.TemporaryDirectory() as path:
            def op(**kw): return execute(path,kw)
            op(op='course.init',title='Physics')
            op(op='curriculum.save',concepts=[{'id':c,'title':c} for c in 'abc'],route=['a','b','c'],coverage=[])
            op(op='mainline.enter',request_id='enter',concept_id='a',goal='A',next_step='explain')
            self.assertIsNone(op(op='preparation.view')['next_concept_id'],'nothing is prepared before a lesson in the section')
            with self.assertRaises(OperationError) as caught: op(op='preparation.enqueue',id='early')
            self.assertEqual(caught.exception.code,'no_next_section')
            op(op='stream.start',id='practice-a',concept_id='a',prompt='Exercises',channel='practice')
            self.assertIsNone(op(op='preparation.view')['next_concept_id'],'drilling exercises is not a lesson')
            op(op='stream.start',id='lesson-a',concept_id='a',prompt='Teach',channel='mainline')
            self.assertEqual(op(op='preparation.view')['next_concept_id'],'b','a lesson started, even unfinished')
            op(op='stream.pause',id='lesson-a')
            op(op='preparation.enqueue',id='prep')
            op(op='stream.start',id='prep',concept_id='b',prompt='Internal',channel='preparation',record_user=False)
            op(op='stream.event',id='prep',attempt=1,sequence=1,kind='final',text='Prepared')
            op(op='stream.event',id='prep',attempt=1,sequence=2,kind='complete')
            op(op='mainline.enter',request_id='next',concept_id='b',goal='B',next_step='explain')
            self.assertEqual(op(op='preparation.view',concept_id='b')['ready']['id'],'prep','still ready in its own section')
            op(op='preparation.use',id='prep',turn_id='first')
            used=op(op='preparation.use',id='prep',turn_id='second')['job']
            self.assertEqual(used['used_by'],'first','the first turn that read it')
            self.assertNotIn('content',used)
            op(op='mainline.enter',request_id='jump',concept_id='c',goal='C',next_step='explain')
            job=op(op='preparation.view')['jobs'][0]
            self.assertEqual((job['status'],job['reason'],job['used_by']),('stale','The learner moved to another section','first'))
            with self.assertRaises(OperationError) as caught: op(op='preparation.use',id='missing',turn_id='t')
            self.assertEqual(caught.exception.code,'unknown_preparation')

    def test_material_nobody_read_waits_for_its_section_and_a_taught_section_is_not_prepared_again(self):
        with tempfile.TemporaryDirectory() as path:
            def op(**kw): return execute(path,kw)
            op(op='course.init',title='Physics')
            op(op='curriculum.save',concepts=[{'id':c,'title':c} for c in 'abcd'],route=['a','b','c','d'],coverage=[])
            op(op='mainline.enter',request_id='enter',concept_id='b',goal='B',next_step='explain')
            taught(path,'b')
            op(op='preparation.enqueue',id='prep')
            op(op='stream.start',id='prep',concept_id='c',prompt='Internal',channel='preparation',record_user=False)
            op(op='stream.event',id='prep',attempt=1,sequence=1,kind='final',text='Prepared')
            op(op='stream.event',id='prep',attempt=1,sequence=2,kind='complete')
            op(op='mainline.enter',request_id='back',concept_id='a',goal='A',next_step='explain')
            taught(path,'a')
            self.assertIsNone(op(op='preparation.view')['next_concept_id'],'b was taught: it opens on its lessons')
            self.assertEqual(op(op='preparation.view',concept_id='c')['ready']['id'],'prep','unread material waits while the learner is away')
            op(op='mainline.enter',request_id='return',concept_id='c',goal='C',next_step='explain')
            self.assertEqual(op(op='preparation.view',concept_id='c')['ready']['content'],'Prepared','and is there when they arrive')

    def test_preparation_is_internal_and_ready_does_not_change_learning(self):
        with tempfile.TemporaryDirectory() as path:
            def op(**kw): return execute(path,kw)
            op(op='course.init',title='Physics')
            op(op='curriculum.save',concepts=[{'id':'a','title':'A'},{'id':'b','title':'B'}],route=['a','b'],coverage=[])
            op(op='mainline.enter',request_id='enter',concept_id='a',goal='A',next_step='explain')
            taught(path,'a')
            before=op(op='session.resume')
            job=op(op='preparation.enqueue',id='prep')['job']
            self.assertEqual(job['concept_id'],'b')
            op(op='stream.start',id='prep',concept_id='b',prompt='Internal prep',channel='preparation',record_user=False)
            op(op='stream.event',id='prep',attempt=1,sequence=1,kind='final',text='Prepared explanation with uncertainty')
            op(op='stream.event',id='prep',attempt=1,sequence=2,kind='complete')
            op(op='preparation.reconcile')
            ready=op(op='preparation.view',concept_id='b')['ready']
            self.assertEqual(ready['content'],'Prepared explanation with uncertainty')
            self.assertEqual(op(op='session.resume'),before)
            self.assertFalse(op(op='evidence.view',concept_id='b')['independently_verified'])

    def test_changes_to_the_section_discard_material_and_changes_elsewhere_keep_it(self):
        with tempfile.TemporaryDirectory() as path:
            def op(**kw): return execute(path,kw)
            op(op='course.init',title='Physics')
            concepts=[{'id':c,'title':c} for c in 'abcd']
            op(op='curriculum.save',concepts=concepts,route=['a','b','c','d'],coverage=[])
            op(op='mainline.enter',request_id='enter',concept_id='a',goal='A',next_step='explain')
            taught(path,'a')
            def prepare(identifier):
                op(op='preparation.enqueue',id=identifier)
                op(op='stream.start',id=identifier,concept_id='b',prompt='Internal',channel='preparation',record_user=False)
                op(op='stream.event',id=identifier,attempt=1,sequence=1,kind='final',text='Prepared')
                op(op='stream.event',id=identifier,attempt=1,sequence=2,kind='complete')
                return op(op='preparation.view',concept_id='b')
            self.assertIsNotNone(prepare('p1')['ready'])
            op(op='curriculum.save',concepts=[*concepts[:3],{'id':'d','title':'D renamed'}],route=['a','b','c','d'],coverage=[])
            self.assertIsNotNone(op(op='preparation.view',concept_id='b')['ready'],'an edit elsewhere in the course keeps it')
            op(op='curriculum.save',concepts=[concepts[0],{'id':'b','title':'B renamed'},*concepts[2:]],route=['a','b','c','d'],coverage=[])
            state=op(op='preparation.view',concept_id='b')
            self.assertIsNone(state['ready']);self.assertEqual(state['jobs'][0]['status'],'stale','its own section changed')
            prepare('p2')
            op(op='curriculum.save',concepts=[concepts[0],{'id':'b','title':'B renamed'},*concepts[2:]],route=['a','c','b','d'],coverage=[],confirm_reorder=True)
            self.assertEqual(op(op='preparation.view')['jobs'][1]['status'],'stale','b is no longer the next section')

    def test_idle_pipeline_preempted_by_foreground_and_ready_is_injected(self):
        import threading
        import time
        from throughline.server import Host
        class Runner:
            entered=threading.Event();release=threading.Event();cancelled=threading.Event()
            prompts=[]
            def run(self,prompt,cwd,emit,cancel):
                self.prompts.append(prompt)
                if 'Internal preparation task' in prompt:
                    self.entered.set()
                    while not self.release.wait(.01):
                        if cancel.is_set():self.cancelled.set();return
                    text='PREP_UNIQUE: explain with explicit uncertainty'
                else:text='Foreground answer'
                emit({'kind':'final','text':text});emit({'kind':'complete'})
        with tempfile.TemporaryDirectory() as path:
            def op(**kw):return execute(path,kw)
            op(op='course.init',title='Physics');op(op='curriculum.save',concepts=[{'id':'a','title':'A'},{'id':'b','title':'B'}],route=['a','b'],coverage=[])
            op(op='mainline.enter',request_id='enter',concept_id='a',goal='A',next_step='explain')
            taught(path,'a')
            runner=Runner();app=Host(path,runner=runner)
            try:
                self.assertTrue(runner.entered.wait(3),'automatic next-section preparation must start')
                foreground=app.start_turn({'concept_id':'a','channel':'sidequestion','prompt':'Small question'})['turn']
                self.assertEqual(app.wait(foreground['id'],3)['status'],'completed')
                self.assertTrue(runner.cancelled.wait(3))
                runner.release.set()
                deadline=time.time()+4
                while time.time()<deadline:
                    state=app.preparation.state()
                    if any(j['status']=='ready' for j in state['jobs']):break
                    time.sleep(.05)
                self.assertTrue(any(j['status']=='ready' for j in state['jobs']))
                op(op='mainline.enter',request_id='next',concept_id='b',goal='B',next_step='explain')
                turn=app.start_turn({'concept_id':'b','channel':'sidequestion','prompt':'Explain'})['turn'];app.wait(turn['id'],3)
                self.assertIn('PREP_UNIQUE',runner.prompts[-1])
                self.assertEqual(op(op='preparation.view')['jobs'][-1]['used_by'],turn['id'])
                self.assertNotIn('PREP_UNIQUE',str(op(op='session.resume')['recent_interactions']))
            finally:app.close()

    def test_failed_preparation_falls_back_and_shutdown_does_not_schedule(self):
        import time
        from throughline.server import Host
        class Runner:
            prompts=[]
            def run(self,prompt,cwd,emit,cancel):
                self.prompts.append(prompt)
                if 'Internal preparation task' in prompt:raise RuntimeError('preparation provider unavailable')
                emit({'kind':'final','text':'Teacher fallback'});emit({'kind':'complete'})
        with tempfile.TemporaryDirectory() as path:
            def op(**kw):return execute(path,kw)
            op(op='course.init',title='Physics');op(op='curriculum.save',concepts=[{'id':'a','title':'A'},{'id':'b','title':'B'}],route=['a','b'],coverage=[])
            op(op='mainline.enter',request_id='enter',concept_id='a',goal='A',next_step='explain')
            taught(path,'a')
            runner=Runner();app=Host(path,runner=runner)
            deadline=time.time()+3
            while time.time()<deadline:
                jobs=app.preparation.state()['jobs']
                if jobs and jobs[-1]['status']=='failed':break
                time.sleep(.03)
            self.assertEqual(jobs[-1]['status'],'failed')
            time.sleep(.5)
            self.assertEqual(len(app.preparation.state()['jobs']),1)
            op(op='mainline.enter',request_id='next',concept_id='b',goal='B',next_step='explain')
            turn=app.start_turn({'concept_id':'b','channel':'sidequestion','prompt':'Explain'})['turn'];self.assertEqual(app.wait(turn['id'],3)['final_text'],'Teacher fallback')
            self.assertIn('Complete the necessary source checks',runner.prompts[-1]);app.close()
            count=len(runner.prompts);time.sleep(.5)
            self.assertEqual(len(runner.prompts),count)
            self.assertFalse(app.preparation.schedule()['scheduled'])

    def test_orphaned_preparation_recovers_as_failed(self):
        from throughline.server import Host
        with tempfile.TemporaryDirectory() as path:
            def op(**kw):return execute(path,kw)
            op(op='course.init',title='Physics');op(op='curriculum.save',concepts=[{'id':'a','title':'A'},{'id':'b','title':'B'}],route=['a','b'],coverage=[])
            op(op='mainline.enter',request_id='enter',concept_id='a',goal='A',next_step='explain')
            taught(path,'a')
            op(op='preparation.enqueue',id='crashed-before-launch')
            app=Host(path)
            try:self.assertEqual(app.preparation.state()['jobs'][0]['status'],'failed')
            finally:app.close()
