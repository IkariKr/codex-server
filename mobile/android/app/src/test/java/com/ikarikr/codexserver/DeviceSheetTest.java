package com.ikarikr.codexserver;

import org.junit.Test;
import static org.junit.Assert.*;

public class DeviceSheetTest {
    @Test public void convertsOpaqueColorsAndRejectsMalformedValues() {
        assertArrayEquals(new int[]{0xff000000,0xffffffff,0xffaaaaaa},DeviceSheet.parseColors("0,16777215,11184810"));
        for (String bad : new String[]{"","0,1","1,2,3,4","1,-2,3","1,2,16777216","1,2,99999999999"})
            assertNull(DeviceSheet.parseColors(bad));
    }
}
