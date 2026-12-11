#![allow(non_camel_case_types, non_snake_case, non_upper_case_globals, dead_code, clippy::all)]
include!(concat!(env!("OUT_DIR"), "/bindings.rs"));

impl TelemVect3 {
    pub fn xyz(&self) -> [f64; 3] {
        // SAFETY: both union members are three f64s; any bit pattern is a valid f64.
        unsafe { self.__bindgen_anon_1.data }
    }

    pub fn from_xyz(xyz: [f64; 3]) -> Self {
        Self { __bindgen_anon_1: TelemVect3__bindgen_ty_1 { data: xyz } }
    }
}
