//! Presentation-only history geometry. No authority over story or component state.
//! Host supplies measured integer CSS-pixel heights and owns mounted views.
const MAX_ITEMS: usize = 100_000;
const MIN_HEIGHT: u32 = 24;
const MAX_HEIGHT: u32 = 100_000;
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HistoryError { Capacity, Height, Index }
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Anchor { pub index: usize, pub offset: u64 }
#[derive(Default)]
pub struct HeightIndex { heights: Vec<u32>, tree: Vec<u64> }
impl HeightIndex {
    pub fn len(&self) -> usize { self.heights.len() }
    pub fn is_empty(&self) -> bool { self.heights.is_empty() }
    fn valid(height:u32)->bool {(MIN_HEIGHT..=MAX_HEIGHT).contains(&height)}
    fn lowbit(i:usize)->usize {i & i.wrapping_neg()}
    /// Sum of the first `count` rows. Count is clamped to length.
    pub fn prefix(&self,count:usize)->u64 {
        let mut i=count.min(self.len());let mut sum=0;
        while i>0 {sum+=self.tree[i-1];i-=Self::lowbit(i);} sum
    }
    pub fn total(&self)->u64 {self.prefix(self.len())}
    pub fn height(&self,index:usize)->Option<u32>{self.heights.get(index).copied()}
    pub fn push(&mut self,height:u32)->Result<usize,HistoryError>{
        if !Self::valid(height){return Err(HistoryError::Height)}
        if self.len()>=MAX_ITEMS{return Err(HistoryError::Capacity)}
        let n=self.len()+1;let prior=self.prefix(n-1)-self.prefix(n-Self::lowbit(n));
        self.heights.push(height);self.tree.push(prior+u64::from(height));Ok(n-1)
    }
    pub fn measure(&mut self,index:usize,height:u32)->Result<(),HistoryError>{
        if !Self::valid(height){return Err(HistoryError::Height)}
        let old=self.height(index).ok_or(HistoryError::Index)?;
        let mut i=index+1;while i<=self.len(){let t=&mut self.tree[i-1];*t=*t-u64::from(old)+u64::from(height);i+=Self::lowbit(i)}
        self.heights[index]=height;Ok(())
    }
    /// Row containing y. At/past end, returns len. O(log n).
    pub fn locate(&self,y:u64)->usize {
        let n=self.len();let mut step=1usize;while step<=n/2{step*=2;}
        let(mut i,mut sum)=(0usize,0u64);while step>0{let next=i+step;if next<=n&&sum+self.tree[next-1]<=y{sum+=self.tree[next-1];i=next;}step/=2;}i
    }
    /// Half-open viewport window including pixel overscan, no linear history scan.
    pub fn window(&self,top:u64,viewport:u64,overscan:u64)->std::ops::Range<usize>{
        if self.is_empty()||viewport==0||top>=self.total(){return self.len()..self.len()}
        let start=self.locate(top.saturating_sub(overscan));
        let end=self.locate(top.saturating_add(viewport).saturating_add(overscan).min(self.total()).saturating_sub(1))+1;
        start..end.min(self.len())
    }
    pub fn anchor(&self,top:u64)->Option<Anchor>{let index=self.locate(top);(index<self.len()).then(||Anchor{index,offset:top-self.prefix(index)})}
    pub fn restore(&self,a:Anchor)->Option<u64>{self.height(a.index).map(|h|self.prefix(a.index)+a.offset.min(u64::from(h)-1))}
}
